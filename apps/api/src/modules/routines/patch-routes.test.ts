// Edit by instruction routes (S-30, LLM-08): propose a patch (nothing stored) and apply it as
// the next version (DM-03, append-only history). Uses the AuthService fake, the in-memory
// child and routine version stores and a fake patch port; no model and no retrieval.
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  routineVersionStore,
  type AuthUser,
} from '../accounts/index.js';
import {
  MAX_INSTRUCTION_CHARS,
  ROUTINE_PATCHES_PATH,
  ROUTINE_PATCH_APPLY_PATH,
  createProposalStore,
  registerRoutineRoutes,
  registerRoutinesUnavailable,
  type RoutinePatchesPort,
  type SetSymbolRefPort,
} from './index.js';

const PUBLIC_URL = 'http://localhost:5173';
const headers = { origin: PUBLIC_URL };
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-be',
  createdAt: new Date(0),
  lastLoginAt: null,
};
const SECRET = 'SENTINEL-INSTRUCTION zwemmen na school';

const doc = (routineId: string, childId: string) => ({
  schemaVersion: '1.1.0',
  id: routineId,
  childId,
  title: 'Na school',
  locale: 'nl-BE',
  createdAt: '2026-10-01T07:00:00.000Z',
  updatedAt: '2026-10-01T07:00:00.000Z',
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
  steps: [
    {
      id: 's1',
      conceptId: 'travel.go-home',
      label: 'Naar huis',
      symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'home' },
      match: { method: 'hybrid-retrieval', confidence: 0.9 },
    },
    {
      id: 's2',
      conceptId: 'meal.snack',
      label: 'Vieruurtje',
      symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'snack' },
      match: { method: 'parent-pick', confidence: 1 },
      time: '16:00',
      notes: 'eigen notitie',
    },
  ],
});

const swimPatch = (routineId: string) => ({
  schemaVersion: '1.0.0',
  baseRoutineId: routineId,
  ops: [
    {
      op: 'add',
      afterStepId: 's2',
      step: { id: 's3', conceptId: 'sport.swimming-lesson', label: 'Zwemles' },
    },
  ],
});

const swimPicture = {
  id: 's3',
  conceptId: 'sport.swimming-lesson',
  conceptFromHint: true,
  symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'swim' },
  match: { method: 'hybrid-retrieval', confidence: 0.9 },
};

async function setup(
  options: {
    patches?: Partial<RoutinePatchesPort> | null;
    /** The model answered outside the EU (PRV-04). */
    leftEu?: boolean;
    /** The stored version 1 already left the EU. */
    storedLeftEu?: boolean;
    user?: AuthUser;
    textLocale?: (locale: string) => boolean;
    describeViews?: (
      refs: SetSymbolRefPort[],
      locale: string,
    ) => Promise<{ ref: SetSymbolRefPort; name: string; imageUrl: string | null }[]>;
  } = {},
) {
  const db = memoryAccountsDatabase();
  const children = childProfileStore({ kind: 'memory', db });
  const child = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  await children.recordConsent('parent-a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
  const versions = routineVersionStore({ kind: 'memory', db });
  const routineId = randomUUID();
  const key = { accountId: 'parent-a', childId: child.id, routineId };
  await versions.create(key, {
    ...doc(routineId, child.id),
    provenance: {
      inputMode: 'text',
      promptId: 'parse-steps@1.1.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model',
      retrievalIndexVersion: 'idx-1',
      leftEu: options.storedLeftEu ?? false,
    },
  });

  const proposals: unknown[] = [];
  const resolves: unknown[] = [];
  const remembered: unknown[] = [];
  const proposalPuts: unknown[] = [];
  const proposalStore = createProposalStore();
  const port: RoutinePatchesPort = {
    propose: async (input) => {
      proposals.push(input);
      return {
        patch: swimPatch(routineId),
        labelFlags: [],
        provenance: {
          promptId: 'edit-patch@1.0.0',
          modelProvider: 'self-hosted',
          modelId: 'dev-model',
          leftEu: options.leftEu ?? false,
        },
      };
    },
    resolve: async (input) => {
      resolves.push(input);
      return input.steps.map((s) => ({ ...swimPicture, id: s.id }));
    },
    ...options.patches,
  };
  const user = options.user ?? parent;
  const app = Fastify();
  registerRoutineRoutes(app, {
    service: createFakeAuthService(user),
    children,
    publicUrl: PUBLIC_URL,
    textLocale: options.textLocale ?? ((locale) => locale === 'nl-BE'),
    drafts: { create: async () => Promise.reject(new Error('not used')) },
    symbolViews: {
      describe: async (refs, locale) => {
        if (options.describeViews) return options.describeViews(refs, locale);
        return refs.map((ref) => ({ ref, name: ref.symbolId, imageUrl: null }));
      },
    },
    memory: {
      remember: async (choice) => void remembered.push(choice),
      check: async () => undefined,
    },
    symbolUse: { usable: async () => true },
    versions,
    proposals: {
      put(record) {
        proposalPuts.push(record);
        return proposalStore.put(record);
      },
      find: (id, expected) => proposalStore.find(id, expected),
      remove: (id) => proposalStore.remove(id),
      purgeAccount: (id) => proposalStore.purgeAccount(id),
    },
    ...(options.patches !== null && { patches: port }),
  });
  const path = (template: string) =>
    template.replace(':childId', child.id).replace(':routineId', routineId);
  return {
    app,
    versions,
    key,
    routineId,
    childId: child.id,
    proposals,
    proposalPuts,
    resolves,
    remembered,
    proposeUrl: path(ROUTINE_PATCHES_PATH),
    applyUrl: path(ROUTINE_PATCH_APPLY_PATH),
  };
}

describe('POST .../routines/:routineId/patches (propose, S-30)', () => {
  it('answers the patch and the routine as it would be, and stores nothing', async () => {
    const { app, proposeUrl, versions, key, proposals, resolves, routineId } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: proposeUrl,
      headers,
      payload: { baseVersion: 1, instruction: SECRET },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json<Record<string, unknown>>();
    expect(body['patch']).toEqual(swimPatch(routineId));
    expect(body['baseVersion']).toBe(1);
    expect(typeof body['proposalId']).toBe('string');
    const routine = body['routine'] as { steps: { id: string }[] };
    expect(routine.steps.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(body['symbols']).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'swim' })]),
    );
    expect((await versions.history(key))?.length).toBe(1);
    // The stored routine's locale; only the parts of the steps the prompt needs.
    expect(proposals).toEqual([
      expect.objectContaining({
        userId: 'parent-a',
        locale: 'nl-BE',
        instruction: SECRET,
        routine: {
          id: routineId,
          title: 'Na school',
          steps: [
            { id: 's1', label: 'Naar huis', conceptId: 'travel.go-home' },
            { id: 's2', label: 'Vieruurtje', conceptId: 'meal.snack', time: '16:00' },
          ],
        },
      }),
    ]);
    expect(resolves).toEqual([
      expect.objectContaining({
        steps: [{ id: 's3', conceptId: 'sport.swimming-lesson', label: 'Zwemles' }],
      }),
    ]);
  });

  it.each([
    [{ baseVersion: 1, instruction: '  ' }],
    [{ baseVersion: 1, instruction: 'x'.repeat(MAX_INSTRUCTION_CHARS + 1) }],
    [{ baseVersion: 0, instruction: 'zwemmen' }],
    [{ baseVersion: 1, instruction: 'zwemmen', extra: 1 }],
  ])('refuses a bad body with 400 invalid-instruction', async (payload) => {
    const { app, proposeUrl, proposals } = await setup();
    const res = await app.inject({ method: 'POST', url: proposeUrl, headers, payload });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-instruction' });
    expect(proposals).toEqual([]);
  });

  it('answers 409 with the latest version when the base is old', async () => {
    const { app, proposeUrl, versions, key, routineId, childId } = await setup();
    await versions.append(key, 1, doc(routineId, childId));
    const res = await app.inject({
      method: 'POST',
      url: proposeUrl,
      headers,
      payload: { baseVersion: 1, instruction: 'zwemmen' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'version-conflict', version: 2 });
  });

  it('maps model errors to fixed codes without the instruction', async () => {
    const failing = (name: string) => ({
      propose: async () => {
        const error = new Error(`boom ${SECRET}`);
        error.name = name;
        throw error;
      },
    });
    for (const [name, status, code] of [
      ['LlmOutputInvalidError', 502, 'parse-failed'],
      ['LlmUnavailableError', 503, 'llm-unavailable'],
      ['Error', 500, 'patch-failed'],
    ] as const) {
      const { app, proposeUrl } = await setup({ patches: failing(name) });
      const res = await app.inject({
        method: 'POST',
        url: proposeUrl,
        headers,
        payload: { baseVersion: 1, instruction: SECRET },
      });
      expect({ name, status: res.statusCode, body: res.json() }).toEqual({
        name,
        status,
        body: { error: code },
      });
      expect(res.body).not.toContain('SENTINEL');
    }
  });

  it('answers 502 parse-failed when the model patch does not fit the routine', async () => {
    const { app, proposeUrl, routineId } = await setup({
      patches: {
        propose: async () => ({
          patch: { ...swimPatch(routineId), ops: [{ op: 'remove', stepId: 's9' }] },
          labelFlags: [],
          provenance: {
            promptId: 'edit-patch@1.0.0',
            modelProvider: 'self-hosted',
            modelId: 'dev-model',
            leftEu: false,
          },
        }),
      },
    });
    const res = await app.inject({
      method: 'POST',
      url: proposeUrl,
      headers,
      payload: { baseVersion: 1, instruction: 'zwemmen' },
    });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: 'parse-failed' });
  });

  it('answers 503 without the patch port', async () => {
    const { app, proposeUrl } = await setup({ patches: null });
    const res = await app.inject({
      method: 'POST',
      url: proposeUrl,
      headers,
      payload: { baseVersion: 1, instruction: 'zwemmen' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'patches-unavailable' });
  });

  it('needs the Origin check like every change', async () => {
    const { app, proposeUrl } = await setup();
    for (const extra of [{}, { origin: 'https://evil.example' }]) {
      const res = await app.inject({
        method: 'POST',
        url: proposeUrl,
        headers: extra,
        payload: { baseVersion: 1, instruction: 'zwemmen' },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden-origin' });
    }
  });

  it('answers 409 text-not-enabled when the routine locale has no text input', async () => {
    const { app, proposeUrl, proposals, resolves, proposalPuts } = await setup({
      user: { ...parent, locale: 'en-ie' },
      textLocale: (locale) => locale === 'en-IE',
    });
    const res = await app.inject({
      method: 'POST',
      url: proposeUrl,
      headers,
      payload: { baseVersion: 1, instruction: 'zwemmen' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'text-not-enabled' });
    expect(proposals).toEqual([]);
    expect(resolves).toEqual([]);
    expect(proposalPuts).toEqual([]);
  });

  it('answers 500 patch-failed and stores no proposal when describing symbols fails', async () => {
    const { app, proposeUrl, proposalPuts } = await setup({
      describeViews: () => Promise.reject(new Error('views down')),
    });
    const res = await app.inject({
      method: 'POST',
      url: proposeUrl,
      headers,
      payload: { baseVersion: 1, instruction: SECRET },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'patch-failed' });
    expect(proposalPuts).toEqual([]);
    expect(res.body).not.toContain('SENTINEL');
  });
});

/** Proposes on version 1 and answers what the page sends back on apply. */
async function proposed(ctx: Awaited<ReturnType<typeof setup>>) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: ctx.proposeUrl,
    headers,
    payload: { baseVersion: 1, instruction: 'zwemmen' },
  });
  const body = res.json<{ patch: unknown; proposalId: string }>();
  return { baseVersion: 1, patch: body.patch, proposalId: body.proposalId };
}

describe('POST .../routines/:routineId/patches/apply (S-30)', () => {
  it('stores the patched routine as the next version and keeps the old one', async () => {
    const ctx = await setup();
    const { app, applyUrl, versions, key, remembered } = ctx;
    const before = (await versions.latest(key))?.document as { steps: unknown[] };
    const payload = await proposed(ctx);
    expect(payload.proposalId).toMatch(/^[0-9a-f-]{36}$/);
    const res = await app.inject({ method: 'POST', url: applyUrl, headers, payload });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ version: number; routine: { steps: { id: string }[] } }>();
    expect(body.version).toBe(2);
    expect(body.routine.steps.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    const history = await versions.history(key);
    expect(history?.map((v) => v.version)).toEqual([2, 1]);
    const stored = (await versions.latest(key))?.document as { steps: unknown[] };
    // Untouched steps are byte-identical in the stored new version.
    expect(JSON.stringify(stored.steps.slice(0, 2))).toBe(JSON.stringify(before.steps));
    expect((await versions.version(key, 1))?.document).toEqual(before);
    // A patch is not a parent's pick: child memory stays as it was (ADR-0084).
    expect(remembered).toEqual([]);
    // A second apply of the same proposal is refused: it was used.
    const again = await app.inject({ method: 'POST', url: applyUrl, headers, payload });
    expect(again.statusCode).toBe(409);
  });

  it('records the edit prompt, its model and where it ran in the new version', async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({
      method: 'POST',
      url: ctx.applyUrl,
      headers,
      payload: await proposed(ctx),
    });
    expect(res.json<{ routine: { provenance: unknown } }>().routine.provenance).toEqual({
      inputMode: 'edit-instruction',
      promptId: 'edit-patch@1.0.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model',
      leftEu: false,
      retrievalIndexVersion: 'idx-1',
    });
  });

  it('keeps leftEu once any version left the EU (PRV-04)', async () => {
    for (const [proposalLeftEu, storedLeftEu, expected] of [
      [true, false, true],
      [false, true, true],
    ] as const) {
      const ctx = await setup({ leftEu: proposalLeftEu, storedLeftEu });
      const res = await ctx.app.inject({
        method: 'POST',
        url: ctx.applyUrl,
        headers,
        payload: await proposed(ctx),
      });
      const routine = res.json<{ routine: { provenance: { leftEu: boolean } } }>().routine;
      expect(routine.provenance.leftEu).toBe(expected);
    }
  });

  it('answers 409 on an old base version and stores nothing', async () => {
    const ctx = await setup();
    const payload = await proposed(ctx);
    await ctx.versions.append(ctx.key, 1, doc(ctx.routineId, ctx.childId));
    const res = await ctx.app.inject({ method: 'POST', url: ctx.applyUrl, headers, payload });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'version-conflict', version: 2 });
    expect((await ctx.versions.history(ctx.key))?.length).toBe(2);
  });

  it('refuses a patch the server did not propose, or an unknown proposal, with 409', async () => {
    const ctx = await setup();
    const payload = await proposed(ctx);
    const changed = {
      ...payload,
      patch: {
        ...swimPatch(ctx.routineId),
        ops: [{ op: 'update', stepId: 's1', fields: { label: 'Iets anders' } }],
      },
    };
    for (const body of [changed, { ...payload, proposalId: randomUUID() }]) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: ctx.applyUrl,
        headers,
        payload: body,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: 'proposal-expired' });
    }
    expect((await ctx.versions.history(ctx.key))?.length).toBe(1);
  });

  it('resolves pictures in the routine locale, not the account locale', async () => {
    const ctx = await setup({
      user: { ...parent, locale: 'en-ie' },
      textLocale: (locale) => locale === 'nl-BE' || locale === 'en-IE',
    });
    const payload = await proposed(ctx);
    const res = await ctx.app.inject({ method: 'POST', url: ctx.applyUrl, headers, payload });
    expect(res.statusCode).toBe(201);
    expect(ctx.proposals).toEqual([expect.objectContaining({ locale: 'nl-BE' })]);
    expect(ctx.resolves).toEqual([
      expect.objectContaining({ locale: 'nl-BE' }),
      expect.objectContaining({ locale: 'nl-BE' }),
    ]);
  });

  it('refuses a body that is not a 1.0.0 patch with a proposal ID with 400', async () => {
    const ctx = await setup();
    const payload = await proposed(ctx);
    for (const body of [
      { ...payload, patch: { ...swimPatch(ctx.routineId), schemaVersion: '0.1.0' } },
      { baseVersion: 1, patch: payload.patch },
    ]) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: ctx.applyUrl,
        headers,
        payload: body,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid-patch' });
    }
  });
});

describe('without the pipeline', () => {
  it('answers 503 on both patch routes', async () => {
    const app = Fastify();
    registerRoutinesUnavailable(app);
    for (const url of [ROUTINE_PATCHES_PATH, ROUTINE_PATCH_APPLY_PATH]) {
      const res = await app.inject({ method: 'POST', url: url.replace(':childId', 'c') });
      expect(res.statusCode).toBe(503);
    }
  });
});
