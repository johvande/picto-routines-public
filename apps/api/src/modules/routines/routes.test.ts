// Routine draft and symbol pick routes (S-22). Uses the AuthService fake, the in-memory child
// store and pipeline fakes; the real harness, retriever and symbol memory run against these
// routes in packages/retrieval/src/routine-drafts.integration.test.ts.
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  RoutineUnreadableError,
  routineVersionStore,
  type AuthUser,
  type RoutineVersionStore,
} from '../accounts/index.js';
import {
  MAX_TEXT_CHARS,
  registerRoutineRoutes,
  type DraftInputPort,
  type DraftResultPort,
  type RememberPort,
  type RoutineExportPort,
  type RoutinePdfsPort,
  type RoutinePreviewPort,
  type RoutineRoutesOptions,
  type SetSymbolRefPort,
} from './index.js';

const PUBLIC_URL = 'http://localhost:5173';
const parent = (id: string, locale = 'nl-BE'): AuthUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  locale,
  createdAt: new Date(0),
  lastLoginAt: null,
});

const ref = (symbolId: string): SetSymbolRefPort & { kind: 'set' } => ({
  kind: 'set',
  setId: 'test-set',
  setVersion: '1.0.0',
  symbolId,
});

/** A draft with one resolved and one unresolved step, as the real pipeline returns. */
const draft = (input: DraftInputPort): DraftResultPort => {
  // A whole routine document; the port types only the parts the route reads.
  const routine = {
    schemaVersion: '1.0.0',
    id: randomUUID(),
    childId: input.childId,
    title: 'Ochtend',
    locale: input.locale,
    layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
    steps: [
      {
        id: 's1',
        conceptId: 'daily.get-up',
        label: 'Opstaan',
        time: '07:00',
        symbol: ref('fx-get-up'),
        match: { method: 'hybrid-retrieval', confidence: 0.9 },
      },
      {
        id: 's2',
        conceptId: 'daily.wait',
        label: 'Piano oefenen',
        symbol: { kind: 'unresolved' },
        match: {
          method: 'hybrid-retrieval',
          confidence: 0.4,
          candidates: [
            { conceptId: 'daily.wait', symbol: ref('fx-wait'), score: 0.4 },
            { conceptId: 'daily.rest', symbol: ref('fx-rest'), score: 0.3 },
            // Same symbol as step 1: listed once in `symbols`.
            { conceptId: 'daily.get-up', symbol: ref('fx-get-up'), score: 0.2 },
          ],
        },
      },
    ],
  };
  return { routine, labelFlags: [] };
};

class NamedError extends Error {
  constructor(name: string) {
    super('failed');
    this.name = name;
  }
}

/** A refusal of the renderer, by name and code like `RenderError` in packages/renderer. */
class FakeRenderError extends Error {
  constructor(
    name: string,
    readonly code: string,
  ) {
    super('refused');
    this.name = name;
  }
}

const PAGE_1 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]);
const PAGE_2 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 2]);
const fakePreview: RoutinePreviewPort = {
  preview: async () => ({
    pageCount: 3,
    pages: [PAGE_1, PAGE_2],
    warnings: [{ code: 'label-truncated', stepId: 's1' }],
  }),
};

const PDF = new TextEncoder().encode('%PDF-1.7\nfake\n%%EOF');
const fakeExporter: RoutineExportPort = { render: async () => ({ pdf: PDF, pageCount: 2 }) };

/** The accounts module's PDF service by shape: one PDF per routine version, in memory. */
function fakePdfs(
  saved: { key: unknown; routineId: string; version: number; pdf: Uint8Array }[],
): RoutinePdfsPort {
  const view = (i: number) => {
    const entry = saved[i]!;
    return {
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      routineId: entry.routineId,
      version: entry.version,
      pageCount: 2,
      byteSize: entry.pdf.byteLength,
      createdAt: '2026-11-01T08:00:00.000Z',
      url: `/v1/pdf-files/${i + 1}?e=1&s=x`,
      expiresAt: '2026-11-01T08:05:00.000Z',
    };
  };
  const at = (key: unknown, routineId: string, version: number) =>
    saved.findIndex(
      (s) =>
        JSON.stringify(s.key) === JSON.stringify(key) &&
        s.routineId === routineId &&
        s.version === version,
    );
  return {
    find: async (key, routineId, version) => {
      const i = at(key, routineId, version);
      return i < 0 ? null : view(i);
    },
    save: async (key, input) => {
      const i = at(key, input.routineId, input.version);
      if (i >= 0) return { pdf: view(i), created: false };
      saved.push({ key, routineId: input.routineId, version: input.version, pdf: input.pdf });
      return { pdf: view(saved.length - 1), created: true };
    },
    removeRoutinePdfs: async () => 0,
  };
}

async function setup(
  options: {
    user?: AuthUser | null;
    consent?: boolean;
    textLocale?: (locale: string) => boolean;
    create?: (input: DraftInputPort) => Promise<DraftResultPort>;
    remember?: (choice: Parameters<RememberPort['remember']>[0]) => Promise<void>;
    /** The check-only call of the symbol memory (S23-10 b); passes by default. */
    check?: (choice: Parameters<RememberPort['check']>[0]) => Promise<void>;
    /** Whether a picture may go on a card; by default only test-set 1.0.0 is enabled. */
    usable?: (ref: SetSymbolRefPort) => Promise<boolean>;
    /** Replaces the in-memory routine version store. */
    versions?: (store: RoutineVersionStore) => RoutineVersionStore;
    /** The page previewer (S-24); null leaves it out. By default two fake PNG pages. */
    preview?: RoutinePreviewPort | null;
    /** Photo IDs of parent-a's child (S-26); undefined leaves the photo port out. */
    photos?: string[];
    /** The PDF renderer (S-25); null leaves it out. By default a fake 2-page PDF. */
    exporter?: RoutineExportPort | null;
    /** The stored PDFs (S-25); null leaves them out. By default an in-memory fake. */
    pdfs?: RoutinePdfsPort | null;
    /** Replaces the default symbol view port. */
    describeViews?: (
      refs: SetSymbolRefPort[],
      locale: string,
    ) => Promise<{ ref: SetSymbolRefPort; name: string; imageUrl: string | null }[]>;
  } = {},
) {
  const user = options.user === undefined ? parent('parent-a') : options.user;
  const db = memoryAccountsDatabase();
  const children = childProfileStore({ kind: 'memory', db });
  const child = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  if (options.consent !== false) {
    await children.recordConsent('parent-a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
  }
  const other = await children.create('parent-b', { nickname: 'Mila', ageBand: null });
  await children.recordConsent('parent-b', other.id, CHILD_CONSENT_WORDING_VERSION, 'nl');

  const inputs: DraftInputPort[] = [];
  const picks: Parameters<RememberPort['remember']>[0][] = [];
  const described: { refs: SetSymbolRefPort[]; locale: string }[] = [];
  const checked: SetSymbolRefPort[] = [];
  /** Order of the symbol checks, memory calls and version appends. */
  const calls: string[] = [];
  const memoryVersions = routineVersionStore({ kind: 'memory', db });
  const wrapped = options.versions ? options.versions(memoryVersions) : memoryVersions;
  const versions: RoutineVersionStore = {
    ...wrapped,
    append: (...args) => (calls.push('append'), wrapped.append(...args)),
  };
  const routeOptions: RoutineRoutesOptions = {
    versions,
    service: createFakeAuthService(user),
    children,
    publicUrl: PUBLIC_URL,
    textLocale: options.textLocale ?? ((locale) => locale === 'nl-BE'),
    drafts: {
      create: async (input) => {
        inputs.push(input);
        return (options.create ?? (async (i) => draft(i)))(input);
      },
    },
    symbolViews: {
      describe: async (refs, locale) => {
        described.push({ refs, locale });
        if (options.describeViews) return options.describeViews(refs, locale);
        return refs.map((r) => ({
          ref: r,
          name: `name-${r.symbolId}`,
          imageUrl: `https://symbols.example/${r.symbolId}.svg`,
        }));
      },
    },
    memory: {
      remember: async (choice) => {
        calls.push('remember');
        picks.push(choice);
        await (options.remember ?? (async () => undefined))(choice);
      },
      check: async (choice) => {
        calls.push('check');
        await (options.check ?? (async () => undefined))(choice);
      },
    },
    symbolUse: {
      usable: async (r) => {
        calls.push('usable');
        checked.push(r);
        if (options.usable) return options.usable(r);
        return r.setId === 'test-set' && r.setVersion === '1.0.0';
      },
    },
  };
  const previewed: Record<string, unknown>[] = [];
  const preview = options.preview === undefined ? fakePreview : options.preview;
  if (preview) {
    routeOptions.preview = {
      preview: (doc) => {
        previewed.push(doc);
        return preview.preview(doc);
      },
    };
  }
  const photoChecks: { key: unknown; photoId: string }[] = [];
  if (options.photos) {
    const own = options.photos;
    const has = (key: { accountId: string; childId: string }, id: string) =>
      key.accountId === 'parent-a' && key.childId === child.id && own.includes(id);
    routeOptions.photos = {
      owns: async (key, photoId) => {
        photoChecks.push({ key, photoId });
        return has(key, photoId);
      },
      urls: async (key, ids) =>
        ids.filter((id) => has(key, id)).map((id) => ({ photoId: id, url: `/signed/${id}` })),
    };
  }
  const rendered: Record<string, unknown>[] = [];
  const exporter = options.exporter === undefined ? fakeExporter : options.exporter;
  if (exporter) {
    routeOptions.exporter = {
      render: (doc) => {
        rendered.push(doc);
        return exporter.render(doc);
      },
    };
  }
  const saved: { key: unknown; routineId: string; version: number; pdf: Uint8Array }[] = [];
  if (options.pdfs !== null) routeOptions.pdfs = options.pdfs ?? fakePdfs(saved);
  const app = Fastify();
  registerRoutineRoutes(app, routeOptions);
  return {
    rendered,
    saved,
    photoChecks,
    app,
    child,
    other,
    inputs,
    picks,
    described,
    checked,
    previewed,
    calls,
    versions: memoryVersions,
  };
}

const headers = { origin: PUBLIC_URL };
const draftUrl = (childId: string) => `/v1/children/${childId}/routines/drafts`;
const pickUrl = (childId: string, conceptId: string) =>
  `/v1/children/${childId}/symbols/${conceptId}`;

// MAX_TEXT_CHARS equals the harness MAX_INPUT_CHARS: checked in the integration test, since
// apps/api cannot type-check the packages/llm source (S21-8 d).
const MAX_INPUT_CHARS = MAX_TEXT_CHARS;

describe('POST /v1/children/:childId/routines/drafts', () => {
  it('limits text to 4000 characters, like the harness', () => {
    expect(MAX_TEXT_CHARS).toBe(4000);
  });

  it('drafts a routine for the session parent in the account locale', async () => {
    const { app, child, inputs } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan, piano oefenen' },
    });
    expect(res.statusCode).toBe(200);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      userId: 'parent-a',
      childId: child.id,
      locale: 'nl-BE',
      text: 'opstaan, piano oefenen',
    });
    expect(inputs[0]?.signal).toBeInstanceOf(AbortSignal);
    const body = res.json<{ routine: { steps: unknown[] }; labelFlags: unknown[] }>();
    expect(body.routine.steps).toHaveLength(2);
    expect(body.labelFlags).toEqual([]);
  });

  it('describes every distinct symbol of steps and candidates, once', async () => {
    const { app, child, described } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(described).toEqual([
      {
        locale: 'nl-BE',
        refs: [
          { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-get-up' },
          { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-wait' },
          { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-rest' },
        ],
      },
    ]);
    expect(res.json<{ symbols: unknown[] }>().symbols).toEqual([
      {
        ref: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-get-up' },
        name: 'name-fx-get-up',
        imageUrl: 'https://symbols.example/fx-get-up.svg',
      },
      {
        ref: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-wait' },
        name: 'name-fx-wait',
        imageUrl: 'https://symbols.example/fx-wait.svg',
      },
      {
        ref: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-rest' },
        name: 'name-fx-rest',
        imageUrl: 'https://symbols.example/fx-rest.svg',
      },
    ]);
  });

  it('canonicalises the account locale before the pipeline (S11-11)', async () => {
    const { app, child, inputs } = await setup({ user: parent('parent-a', 'nl-be') });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(200);
    expect(inputs[0]?.locale).toBe('nl-BE');
  });

  it.each([
    ['userId', { text: 'opstaan', userId: 'parent-b' }],
    ['accountId', { text: 'opstaan', accountId: 'parent-b' }],
    ['locale', { text: 'opstaan', locale: 'fr-BE' }],
    ['childId', { text: 'opstaan', childId: 'x' }],
  ])('refuses a body that names %s (400): identity comes from the session', async (_l, body) => {
    const { app, child, inputs } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-text' });
    expect(inputs).toHaveLength(0);
  });

  it.each([
    ['empty text', { text: '' }],
    ['whitespace only', { text: ' \n\t ' }],
    ['no text', {}],
    ['a number', { text: 42 }],
    ['too long', { text: 'a'.repeat(MAX_INPUT_CHARS + 1) }],
    ['not an object', ['opstaan']],
  ])('refuses %s (400) before the pipeline', async (_label, body) => {
    const { app, child, inputs } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: body as object,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-text' });
    expect(inputs).toHaveLength(0);
  });

  it('accepts text of exactly the limit', async () => {
    const { app, child } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'a'.repeat(MAX_INPUT_CHARS) },
    });
    expect(res.statusCode).toBe(200);
  });

  it('answers 409 text-not-enabled when the account locale has no text input', async () => {
    const { app, child, inputs } = await setup({ textLocale: () => false });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'text-not-enabled' });
    expect(inputs).toHaveLength(0);
  });

  it('answers 409 for an account locale that is not a valid tag', async () => {
    const { app, child, inputs } = await setup({ user: parent('parent-a', 'not a tag') });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(409);
    expect(inputs).toHaveLength(0);
  });

  it.each([
    ['another origin', { origin: 'https://evil.example' }, 403, 'forbidden-origin'],
    ['no Origin header', {}, 403, 'forbidden-origin'],
  ])('refuses %s', async (_label, h, status, error) => {
    const { app, child, inputs } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers: h,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual({ error });
    expect(inputs).toHaveLength(0);
  });

  it('answers 401 without a login', async () => {
    const { app, child, inputs } = await setup({ user: null });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(401);
    expect(inputs).toHaveLength(0);
  });

  it("answers 404 for another parent's child and runs nothing", async () => {
    const { app, other, inputs } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(other.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(404);
    expect(inputs).toHaveLength(0);
  });

  it('answers 403 consent-required without consent (S20-6)', async () => {
    const { app, child, inputs } = await setup({ consent: false });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'consent-required' });
    expect(inputs).toHaveLength(0);
  });

  it('answers 429 with resetsAt when the LLM quota is used up', async () => {
    const error = Object.assign(new NamedError('LlmQuotaExceededError'), {
      resetsAt: new Date('2026-11-01T00:00:00.000Z'),
    });
    const { app, child } = await setup({ create: () => Promise.reject(error) });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({
      error: 'llm-quota-exceeded',
      resetsAt: '2026-11-01T00:00:00.000Z',
    });
  });

  it.each([
    ['LlmInputError', 400, 'invalid-text'],
    ['LlmNoEligibleProviderError', 503, 'llm-unavailable'],
    ['LlmUnavailableError', 503, 'llm-unavailable'],
    ['LlmOutputInvalidError', 502, 'parse-failed'],
    ['RoutineAssemblyError', 502, 'parse-failed'],
    ['VectorIndexStaleError', 503, 'retrieval-unavailable'],
    ['NotEnoughCandidatesError', 503, 'retrieval-unavailable'],
    ['TypeError', 500, 'draft-failed'],
  ])('maps %s to %i %s', async (name, status, code) => {
    const { app, child } = await setup({ create: () => Promise.reject(new NamedError(name)) });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual({ error: code });
  });

  it('never sends the error message (it could hold user text)', async () => {
    const { app, child } = await setup({
      create: () => Promise.reject(new Error('Lukas piano secret')),
    });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.body).not.toContain('Lukas');
    expect(res.body).not.toContain('piano');
  });

  it('aborts the pipeline signal when the client goes away (S11-10)', async () => {
    let seen: AbortSignal | undefined;
    const { app, child } = await setup({
      create: (input) => {
        seen = input.signal;
        return new Promise((_resolve, reject) => {
          input.signal?.addEventListener('abort', () => reject(new NamedError('LlmAbortedError')));
        });
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const address = app.server.address();
      if (address === null || typeof address === 'string') throw new Error('no port');
      const controller = new AbortController();
      const request = fetch(`http://127.0.0.1:${address.port}${draftUrl(child.id)}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'opstaan' }),
        signal: controller.signal,
      }).catch(() => undefined);
      await waitFor(() => seen !== undefined);
      controller.abort();
      await request;
      await waitFor(() => seen?.aborted === true);
      expect(seen?.aborted).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe('draft storage (S-23)', () => {
  it('stores the draft as version 1 for the session parent and answers the version', async () => {
    const { app, child, versions } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ routine: { id: string }; version: number }>();
    expect(body.version).toBe(1);
    const stored = await versions.latest({
      accountId: 'parent-a',
      childId: child.id,
      routineId: body.routine.id,
    });
    expect(stored).toEqual({ version: 1, document: body.routine });
  });

  it('still answers the stored draft when describing symbols fails', async () => {
    const { app, child, versions } = await setup({
      describeViews: () => Promise.reject(new Error('views down')),
    });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ routine: { id: string }; version: number; symbols: unknown[] }>();
    expect(body.version).toBe(1);
    expect(body.symbols).toEqual([]);
    expect(
      (
        await versions.latest({
          accountId: 'parent-a',
          childId: child.id,
          routineId: body.routine.id,
        })
      )?.version,
    ).toBe(1);
  });

  it('answers 500 save-failed and no routine when storing fails', async () => {
    const { app, child } = await setup({
      versions: (store) => ({ ...store, create: () => Promise.reject(new Error('db down')) }),
    });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'save-failed' });
  });

  it('stores nothing for a failed draft', async () => {
    const { app, child } = await setup({
      create: () => Promise.reject(new NamedError('LlmAbortedError')),
      versions: (store) => ({
        ...store,
        create: () => Promise.reject(new Error('must not be called')),
      }),
    });
    const res = await app.inject({
      method: 'POST',
      url: draftUrl(child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    expect(res.statusCode).toBe(499);
  });
});

describe('POST /v1/children/:childId/routines/:routineId/versions (S-23)', () => {
  const editUrl = (childId: string, routineId: string) =>
    `/v1/children/${childId}/routines/${routineId}/versions`;
  const rest = { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-rest' };

  /** A drafted routine (version 1) of parent-a's child. */
  async function drafted(options: Parameters<typeof setup>[0] = {}) {
    const ctx = await setup(options);
    const res = await ctx.app.inject({
      method: 'POST',
      url: draftUrl(ctx.child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    const routineId = res.json<{ routine: { id: string } }>().routine.id;
    const edit = (payload: object, childId = ctx.child.id) =>
      ctx.app.inject({ method: 'POST', url: editUrl(childId, routineId), headers, payload });
    return { ...ctx, routineId, edit };
  }

  type EditAnswer = {
    version: number;
    routine: { steps: { id: string; label: string; conceptId: string }[] };
    labelFlags: unknown[];
    symbols: { ref: unknown; name: string }[];
  };

  it('applies an edit, stores it as version 2 and answers the routine with symbols', async () => {
    const { edit, versions, child, routineId } = await drafted();
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'rename', stepId: 's1', label: 'Uit bed' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<EditAnswer>();
    expect(body.version).toBe(2);
    expect(body.routine.steps[0]?.label).toBe('Uit bed');
    expect(body.labelFlags).toEqual([]);
    expect(body.symbols.map((s) => s.name)).toContain('name-fx-get-up');
    const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
    expect(stored).toEqual({ version: 2, document: body.routine });
  });

  it('sets the routine title as the next version (issue #70)', async () => {
    const { edit } = await drafted();
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'set-title', title: '  Ochtend (vakantie) ' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<{
      version: number;
      routine: { title: string; steps: { id: string }[] };
    }>();
    expect(body.version).toBe(2);
    expect(body.routine.title).toBe('Ochtend (vakantie)');
    expect(body.routine.steps.map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('keeps every version: two edits give versions 2 and 3', async () => {
    const { edit } = await drafted();
    await edit({ baseVersion: 1, edit: { op: 'set-time', stepId: 's1', time: '07:15' } });
    const res = await edit({
      baseVersion: 2,
      edit: { op: 'set-done-box', stepId: 's1', value: true },
    });
    expect(res.json<EditAnswer>().version).toBe(3);
  });

  it('answers 409 with the latest version on an older base and stores nothing', async () => {
    const { edit, versions, child, routineId } = await drafted();
    await edit({ baseVersion: 1, edit: { op: 'rename', stepId: 's1', label: 'A' } });
    const res = await edit({ baseVersion: 1, edit: { op: 'rename', stepId: 's1', label: 'B' } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'version-conflict', version: 2 });
    const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
    expect(stored?.version).toBe(2);
  });

  /**
   * The symbol memory's check as for a picture of another concept than the step's: with
   * `markAccountDefault` (the account default's concept check) it refuses the symbol.
   */
  const otherConcept = (choice: Parameters<RememberPort['check']>[0]) =>
    choice.markAccountDefault
      ? Promise.reject(new NamedError('SymbolNotForConceptError'))
      : Promise.resolve();

  /** The fake draft with step s2's concept marked as the model's hint (assembleRoutine). */
  const hinted = async (input: DraftInputPort): Promise<DraftResultPort> => {
    const result = draft(input);
    const steps = result.routine.steps.map((s, i) =>
      i === 1 ? { ...s, conceptFromHint: true } : s,
    );
    return { ...result, routine: { ...result.routine, steps } };
  };

  // ADR-0084 (S23-9): the step keeps its concept, and child memory keeps the picture for it.
  // S23b-0 option (c): only when the step's concept is the model's hint, the key match() reads.
  it('swaps to a picture of another concept on a step from the hint: memory learns it', async () => {
    const { edit, picks, child, calls } = await drafted({ create: hinted, check: otherConcept });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's2', conceptId: 'daily.rest', symbol: rest },
    });
    expect(res.statusCode).toBe(201);
    expect(picks).toEqual([
      { accountId: 'parent-a', childId: child.id, conceptId: 'daily.wait', symbol: rest },
    ]);
    const step = res.json<EditAnswer>().routine.steps[1];
    expect(step).toMatchObject({
      conceptId: 'daily.wait',
      conceptFromHint: true,
      symbol: { kind: 'set', ...rest },
    });
    // S23-10 (b): checks first, child memory only after the version is stored.
    expect(calls.slice(-4)).toEqual(['usable', 'check', 'append', 'remember']);
  });

  // S23b-0 option (c): retrieval chose the step's concept, or the document is older than
  // schema 1.1.0 (no mark): match() would not read child memory under this concept.
  it('swaps to a picture of another concept on a step not from the hint: nothing remembered', async () => {
    const { edit, picks, calls, versions, child, routineId } = await drafted({
      check: otherConcept,
    });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's2', conceptId: 'daily.rest', symbol: rest },
    });
    expect(res.statusCode).toBe(201);
    const step = res.json<EditAnswer>().routine.steps[1];
    expect(step).toMatchObject({ conceptId: 'daily.wait', symbol: { kind: 'set', ...rest } });
    expect(step).not.toHaveProperty('conceptFromHint');
    expect(picks).toEqual([]);
    expect(calls.slice(-3)).toEqual(['usable', 'check', 'append']);
    const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
    expect(stored?.version).toBe(2);
  });

  it('remembers a swap to a picture of the same concept on a step not from the hint', async () => {
    const seen: Parameters<RememberPort['check']>[0][] = [];
    const { edit, picks, child } = await drafted({
      check: async (choice) => void seen.push(choice),
    });
    const wait = { ...rest, symbolId: 'fx-wait-2' };
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's2', conceptId: 'daily.wait', symbol: wait },
    });
    expect(res.statusCode).toBe(201);
    // The server tells same from other concept by the step's concept, not the page's claim.
    expect(seen).toEqual([{ conceptId: 'daily.wait', symbol: wait, markAccountDefault: true }]);
    expect(picks).toEqual([
      { accountId: 'parent-a', childId: child.id, conceptId: 'daily.wait', symbol: wait },
    ]);
  });

  it('treats a swap as another concept when the page claims the step concept falsely', async () => {
    const seen: Parameters<RememberPort['check']>[0][] = [];
    const { edit, picks } = await drafted({
      check: (choice) => (seen.push(choice), otherConcept(choice)),
    });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's2', conceptId: 'daily.wait', symbol: rest },
    });
    expect(res.statusCode).toBe(201);
    // The fake answers for fx-rest as a picture of daily.rest, whatever the page claims.
    expect(seen).toEqual([{ conceptId: 'daily.wait', symbol: rest, markAccountDefault: true }]);
    expect(res.json<EditAnswer>().routine.steps[1]).toMatchObject({
      conceptId: 'daily.wait',
      symbol: { kind: 'set', ...rest },
    });
    expect(picks).toEqual([]);
  });

  it('adds a step through the checks and remember() as well', async () => {
    const { edit, picks, calls } = await drafted();
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'add', index: 2, conceptId: 'daily.rest', symbol: rest, label: 'Rusten' },
    });
    expect(res.statusCode).toBe(201);
    expect(picks.map((p) => p.conceptId)).toEqual(['daily.rest']);
    expect(res.json<EditAnswer>().routine.steps.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(calls.slice(-4)).toEqual(['usable', 'check', 'append', 'remember']);
  });

  it.each([
    ['swap', 'UnknownSymbolError', 'symbol-not-enabled'],
    ['add', 'UnknownSymbolError', 'symbol-not-enabled'],
    ['add', 'SymbolNotForConceptError', 'symbol-not-for-concept'],
  ])('answers 422 and stores nothing when the check of an %s throws %s', async (op, name, code) => {
    const { edit, versions, child, routineId, picks } = await drafted({
      check: () => Promise.reject(new NamedError(name)),
    });
    const res = await edit({
      baseVersion: 1,
      edit:
        op === 'swap'
          ? { op, stepId: 's2', conceptId: 'daily.rest', symbol: rest }
          : { op, index: 2, conceptId: 'daily.rest', symbol: rest, label: 'Rusten' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: code });
    expect(picks).toEqual([]);
    const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
    expect(stored?.version).toBe(1);
  });

  it('writes nothing to child memory when the append loses a version race (S23-10 b)', async () => {
    const { edit, picks, calls } = await drafted({
      versions: (store) => ({ ...store, append: () => Promise.resolve('conflict' as const) }),
    });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's2', conceptId: 'daily.rest', symbol: rest },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'version-conflict' });
    expect(picks).toEqual([]);
    expect(calls).toContain('check');
  });

  it('answers 201 with the stored version when child memory fails after the append', async () => {
    const { edit, versions, child, routineId } = await drafted({
      remember: () => Promise.reject(new Error('db down')),
    });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's2', conceptId: 'daily.rest', symbol: rest },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<EditAnswer>().version).toBe(2);
    const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
    expect(stored?.version).toBe(2);
  });

  it.each([
    ['a disabled set', { ...rest, setId: 'other-set' }],
    ['an old version of the enabled set', { ...rest, setVersion: '0.9.0' }],
  ])(
    'answers 422 symbol-not-enabled for a picture of %s, before remember()',
    async (_what, symbol) => {
      const { edit, picks, checked, versions, child, routineId } = await drafted();
      for (const payload of [
        { op: 'swap', stepId: 's2', conceptId: 'daily.rest', symbol },
        { op: 'add', index: 2, conceptId: 'daily.rest', symbol, label: 'Rusten' },
      ]) {
        const res = await edit({ baseVersion: 1, edit: payload });
        expect(res.statusCode).toBe(422);
        expect(res.json()).toEqual({ error: 'symbol-not-enabled' });
      }
      expect(checked).toEqual([symbol, symbol]);
      expect(picks).toEqual([]);
      const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
      expect(stored?.version).toBe(1);
    },
  );

  it('answers 422 symbol-not-enabled when the licence check refuses the picture', async () => {
    // The release profile's check also refuses an enabled set whose use is not cleared.
    const { edit, picks } = await drafted({ usable: () => Promise.resolve(false) });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's2', conceptId: 'daily.rest', symbol: rest },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'symbol-not-enabled' });
    expect(picks).toEqual([]);
  });

  it('checks no picture for edits that do not set one', async () => {
    const { edit, checked } = await drafted();
    await edit({ baseVersion: 1, edit: { op: 'rename', stepId: 's1', label: 'Uit bed' } });
    expect(checked).toEqual([]);
  });

  it('answers 422 invalid-index for an add past the end', async () => {
    const { edit } = await drafted();
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'add', index: 3, conceptId: 'daily.rest', symbol: rest, label: 'Rusten' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'invalid-index' });
  });

  it('answers 422 invalid-index for a move past the end', async () => {
    const { edit } = await drafted();
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'move', stepId: 's1', toIndex: 2 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'invalid-index' });
  });

  it('still answers the stored edit when describing symbols fails', async () => {
    let n = 0;
    const { edit } = await drafted({
      describeViews: async (refs) => {
        n += 1;
        if (n > 1) throw new Error('views down');
        return refs.map((r) => ({
          ref: r,
          name: `name-${r.symbolId}`,
          imageUrl: `https://symbols.example/${r.symbolId}.svg`,
        }));
      },
    });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'rename', stepId: 's1', label: 'Uit bed' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ version: 2, symbols: [] });
  });

  it.each([
    ['the last step', 'last-step'],
    ['an unknown step', 'step-not-found'],
  ])('answers 422 for removing %s', async (what, code) => {
    const { edit } = await drafted();
    if (what === 'the last step') {
      await edit({ baseVersion: 1, edit: { op: 'remove', stepId: 's2' } });
      const res = await edit({ baseVersion: 2, edit: { op: 'remove', stepId: 's1' } });
      expect(res.statusCode).toBe(422);
      expect(res.json()).toEqual({ error: code });
    } else {
      const res = await edit({ baseVersion: 1, edit: { op: 'remove', stepId: 's9' } });
      expect(res.statusCode).toBe(422);
      expect(res.json()).toEqual({ error: code });
    }
  });

  it.each([
    ['no edit', { baseVersion: 1 }],
    ['no base version', { edit: { op: 'remove', stepId: 's1' } }],
    ['a base version 0', { baseVersion: 0, edit: { op: 'remove', stepId: 's1' } }],
    ['an extra field', { baseVersion: 1, edit: { op: 'remove', stepId: 's1' }, routine: {} }],
    ['a whole document', { baseVersion: 1, routine: { steps: [] } }],
    ['a blank label', { baseVersion: 1, edit: { op: 'rename', stepId: 's1', label: ' ' } }],
    ['a blank title', { baseVersion: 1, edit: { op: 'set-title', title: ' ' } }],
    [
      'a title with a control character',
      { baseVersion: 1, edit: { op: 'set-title', title: 'a\u0007b' } },
    ],
  ])('refuses %s (400)', async (_label, payload) => {
    const { edit } = await drafted();
    const res = await edit(payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-edit' });
  });

  it("answers 404 for another parent's child and for an unknown routine", async () => {
    const { edit, other, app, child } = await drafted();
    const foreign = await edit({ baseVersion: 1, edit: { op: 'remove', stepId: 's1' } }, other.id);
    expect(foreign.statusCode).toBe(404);
    const unknown = await app.inject({
      method: 'POST',
      url: editUrl(child.id, randomUUID()),
      headers,
      payload: { baseVersion: 1, edit: { op: 'remove', stepId: 's1' } },
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: 'routine-not-found' });
  });

  it('refuses a foreign Origin (403) and a missing login (401)', async () => {
    const { app, child, routineId } = await drafted();
    const foreign = await app.inject({
      method: 'POST',
      url: editUrl(child.id, routineId),
      headers: { origin: 'https://evil.example' },
      payload: { baseVersion: 1, edit: { op: 'remove', stepId: 's1' } },
    });
    expect(foreign.statusCode).toBe(403);
    const anonymous = await setup({ user: null });
    const res = await anonymous.app.inject({
      method: 'POST',
      url: editUrl(anonymous.child.id, routineId),
      headers,
      payload: { baseVersion: 1, edit: { op: 'remove', stepId: 's1' } },
    });
    expect(res.statusCode).toBe(401);
  });

  it('answers 500 routine-unreadable for a stored document without steps', async () => {
    const { edit } = await drafted({
      versions: (store) => ({
        ...store,
        latest: async (key) => {
          const found = await store.latest(key);
          return found && { version: found.version, document: { id: 'x' } };
        },
      }),
    });
    const res = await edit({ baseVersion: 1, edit: { op: 'remove', stepId: 's1' } });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'routine-unreadable' });
  });

  it('answers 500 routine-unreadable when the store cannot read the row (POST and GET)', async () => {
    const { edit, app, child, routineId } = await drafted({
      versions: (store) => ({
        ...store,
        latest: () => Promise.reject(new RoutineUnreadableError()),
      }),
    });
    const res = await edit({ baseVersion: 1, edit: { op: 'remove', stepId: 's1' } });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'routine-unreadable' });
    const read = await app.inject({
      method: 'GET',
      url: `/v1/children/${child.id}/routines/${routineId}`,
    });
    expect(read.statusCode).toBe(500);
    expect(read.json()).toEqual({ error: 'routine-unreadable' });
  });

  it('still answers a stored routine when describing symbols fails', async () => {
    const ctx = await setup({
      describeViews: () => Promise.reject(new Error('views down')),
    });
    const routineId = randomUUID();
    const doc = {
      ...draft({ userId: 'parent-a', childId: ctx.child.id, locale: 'nl-BE', text: 'x' }).routine,
      id: routineId,
    };
    await ctx.versions.create({ accountId: 'parent-a', childId: ctx.child.id, routineId }, doc);
    const res = await ctx.app.inject({
      method: 'GET',
      url: `/v1/children/${ctx.child.id}/routines/${routineId}`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ version: 1, symbols: [], photos: [] });
  });

  it('runs the consent guard on GET, without an Origin check (a read)', async () => {
    const ctx = await setup({ consent: false });
    const routineId = randomUUID();
    const doc = {
      ...draft({ userId: 'parent-a', childId: ctx.child.id, locale: 'nl-BE', text: 'x' }).routine,
      id: routineId,
    };
    await ctx.versions.create({ accountId: 'parent-a', childId: ctx.child.id, routineId }, doc);
    const url = `/v1/children/${ctx.child.id}/routines/${routineId}`;
    const noConsent = await ctx.app.inject({ method: 'GET', url });
    expect(noConsent.statusCode).toBe(403);
    expect(noConsent.json()).toEqual({ error: 'consent-required' });

    const { app, child, routineId: own } = await drafted();
    const read = await app.inject({
      method: 'GET',
      url: `/v1/children/${child.id}/routines/${own}`,
    });
    expect(read.statusCode).toBe(200);
    const anonymous = await setup({ user: null });
    const res = await anonymous.app.inject({
      method: 'GET',
      url: `/v1/children/${anonymous.child.id}/routines/${own}`,
    });
    expect(res.statusCode).toBe(401);
  });

  it('reads the latest version back with its symbols (GET), only for the own child', async () => {
    const { edit, app, child, other, routineId } = await drafted();
    await edit({ baseVersion: 1, edit: { op: 'rename', stepId: 's1', label: 'Uit bed' } });
    const url = `/v1/children/${child.id}/routines/${routineId}`;
    const res = await app.inject({ method: 'GET', url, headers });
    expect(res.statusCode).toBe(200);
    const body = res.json<EditAnswer>();
    expect(body.version).toBe(2);
    expect(body.routine.steps[0]?.label).toBe('Uit bed');
    expect(body.symbols.map((s) => s.name)).toContain('name-fx-get-up');
    const foreign = await app.inject({
      method: 'GET',
      url: `/v1/children/${other.id}/routines/${routineId}`,
      headers,
    });
    expect(foreign.statusCode).toBe(404);
    const unknown = await app.inject({
      method: 'GET',
      url: `/v1/children/${child.id}/routines/${randomUUID()}`,
      headers,
    });
    expect(unknown.json()).toEqual({ error: 'routine-not-found' });
  });

  it('never sends labels in an error answer', async () => {
    const { edit } = await drafted({
      versions: (store) => ({ ...store, append: () => Promise.reject(new Error('Opstaan')) }),
    });
    const res = await edit({ baseVersion: 1, edit: { op: 'rename', stepId: 's1', label: 'x' } });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'save-failed' });
  });
});

async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('PUT /v1/children/:childId/symbols/:conceptId', () => {
  const symbol = { setId: 'test-set', setVersion: '1.0.0', symbolId: 'fx-rest' };

  it('remembers the pick for the child with the session account (S10-5, S10-8)', async () => {
    const { app, child, picks } = await setup();
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: { symbol },
    });
    expect(res.statusCode).toBe(204);
    expect(picks).toEqual([
      {
        accountId: 'parent-a',
        childId: child.id,
        conceptId: 'daily.rest',
        symbol,
        markAccountDefault: false,
      },
    ]);
  });

  it('passes "use for all my children" as markAccountDefault', async () => {
    const { app, child, picks } = await setup();
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: { symbol, markAccountDefault: true },
    });
    expect(res.statusCode).toBe(204);
    expect(picks[0]?.markAccountDefault).toBe(true);
  });

  it.each([
    ['an account in the body', { symbol, accountId: 'parent-b' }],
    ['no symbol', {}],
    ['a symbol with extra fields', { symbol: { ...symbol, kind: 'set' } }],
    ['a bad set ID', { symbol: { ...symbol, setId: 'Test Set' } }],
    ['an empty symbol ID', { symbol: { ...symbol, symbolId: '' } }],
    ['a symbol ID with a path', { symbol: { ...symbol, symbolId: '../x' } }],
    ['a long set version', { symbol: { ...symbol, setVersion: '1'.repeat(41) } }],
    ['a non-boolean default flag', { symbol, markAccountDefault: 'yes' }],
  ])('refuses %s (400)', async (_label, body) => {
    const { app, child, picks } = await setup();
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-pick' });
    expect(picks).toHaveLength(0);
  });

  it.each(['Daily.Rest', 'rest', 'daily..rest', 'daily.rest.'])(
    'refuses the concept ID %s (400)',
    async (conceptId) => {
      const { app, child, picks } = await setup();
      const res = await app.inject({
        method: 'PUT',
        url: pickUrl(child.id, conceptId),
        headers,
        payload: { symbol },
      });
      expect(res.statusCode).toBe(400);
      expect(picks).toHaveLength(0);
    },
  );

  it('answers 422 when remember() refuses the symbol for the account default', async () => {
    const { app, child } = await setup({
      remember: () => Promise.reject(new NamedError('SymbolNotForConceptError')),
    });
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: { symbol, markAccountDefault: true },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'symbol-not-for-concept' });
  });

  it('answers 422 symbol-not-enabled for an unknown symbol', async () => {
    const { app, child } = await setup({
      remember: () => Promise.reject(new NamedError('UnknownSymbolError')),
    });
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: { symbol },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'symbol-not-enabled' });
  });

  // ADR-0084: the concept check no longer guards a pick, so the enabled-set and licence check
  // runs on this route too, before child memory.
  it.each([
    ['a disabled set', { ...symbol, setId: 'other-set' }],
    ['an old version of the enabled set', { ...symbol, setVersion: '0.9.0' }],
  ])('answers 422 symbol-not-enabled for a picture of %s, before remember()', async (_w, s) => {
    const { app, child, picks, checked } = await setup();
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: { symbol: s },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'symbol-not-enabled' });
    expect(checked).toEqual([s]);
    expect(picks).toEqual([]);
  });

  it('answers 422 symbol-not-enabled when the licence check refuses the pick', async () => {
    const { app, child, picks } = await setup({ usable: () => Promise.resolve(false) });
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: { symbol },
    });
    expect(res.statusCode).toBe(422);
    expect(picks).toEqual([]);
  });

  it('answers 500 pick-failed on other errors', async () => {
    const { app, child } = await setup({
      remember: () => Promise.reject(new Error('db down')),
    });
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers,
      payload: { symbol },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'pick-failed' });
  });

  it.each([
    [
      'a foreign Origin',
      { user: undefined, consent: true },
      { origin: 'https://evil.example' },
      403,
    ],
    ['no login', { user: null, consent: true }, headers, 401],
    ['no consent', { user: undefined, consent: false }, headers, 403],
  ] as const)('refuses a pick with %s', async (_label, opts, h, status) => {
    const { app, child, picks } = await setup(opts);
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(child.id, 'daily.rest'),
      headers: h,
      payload: { symbol },
    });
    expect(res.statusCode).toBe(status);
    expect(picks).toHaveLength(0);
  });

  it("refuses a pick for another parent's child (404)", async () => {
    const { app, other, picks } = await setup();
    const res = await app.inject({
      method: 'PUT',
      url: pickUrl(other.id, 'daily.rest'),
      headers,
      payload: { symbol },
    });
    expect(res.statusCode).toBe(404);
    expect(picks).toHaveLength(0);
  });
});

describe('layout and preview (S-24)', () => {
  const layout = {
    template: 'horizontal-row',
    paper: { size: 'Letter', orientation: 'landscape' },
    options: { colourMode: 'bw', cutLines: false },
  };

  /** A drafted routine (version 1) of parent-a's child, with a preview reader. */
  async function drafted(options: Parameters<typeof setup>[0] = {}) {
    const ctx = await setup(options);
    const res = await ctx.app.inject({
      method: 'POST',
      url: draftUrl(ctx.child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    const routineId = res.json<{ routine: { id: string } }>().routine.id;
    const base = `/v1/children/${ctx.child.id}/routines/${routineId}`;
    const preview = (query: string, childId = ctx.child.id) =>
      ctx.app.inject({
        method: 'GET',
        url: `/v1/children/${childId}/routines/${routineId}/preview${query}`,
      });
    const edit = (payload: object) =>
      ctx.app.inject({ method: 'POST', url: `${base}/versions`, headers, payload });
    return { ...ctx, routineId, preview, edit };
  }

  it('stores a layout choice as the next version', async () => {
    const { edit } = await drafted();
    const res = await edit({ baseVersion: 1, edit: { op: 'set-layout', layout } });
    expect(res.statusCode).toBe(201);
    const body = res.json<{ version: number; routine: { layout: unknown } }>();
    expect(body.version).toBe(2);
    expect(body.routine.layout).toEqual(layout);
  });

  it('refuses a layout outside the schema with invalid-edit', async () => {
    const { edit } = await drafted();
    const res = await edit({
      baseVersion: 1,
      edit: {
        op: 'set-layout',
        layout: { ...layout, paper: { size: 'custom', widthMm: 20, heightMm: 20 } },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-edit' });
  });

  it('previews the stored version: base64 PNG pages, page count and warnings, not cached', async () => {
    const { preview, previewed, edit } = await drafted();
    await edit({ baseVersion: 1, edit: { op: 'set-layout', layout } });
    const res = await preview('?version=2');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json()).toEqual({
      version: 2,
      pageCount: 3,
      pages: [Buffer.from(PAGE_1).toString('base64'), Buffer.from(PAGE_2).toString('base64')],
      warnings: [{ code: 'label-truncated', stepId: 's1' }],
    });
    // The server renders what it stored, never a document from the browser.
    expect(previewed).toHaveLength(1);
    expect(previewed[0]).toMatchObject({ layout });
  });

  it('answers 409 with the latest version when the asked version is not the latest', async () => {
    const { preview, previewed, edit } = await drafted();
    await edit({ baseVersion: 1, edit: { op: 'set-layout', layout } });
    const res = await preview('?version=1');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'version-conflict', version: 2 });
    expect(previewed).toHaveLength(0);
  });

  it.each(['', '?version=0', '?version=1.5', '?version=abc', '?version=1&version=2'])(
    'refuses the version query %j with invalid-version',
    async (query) => {
      const { preview } = await drafted();
      const res = await preview(query);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid-version' });
    },
  );

  it.each([
    ['UnresolvedStepsError', 'unresolved-steps'],
    ['RenderError', 'paper-too-small'],
    ['RenderError', 'paper-size'],
    ['CardsPerPageError', 'cards-per-page'],
    ['BwNotAllowedError', 'bw-not-allowed'],
    ['RenderError', 'bw-unsupported-asset'],
    ['MissingGlyphsError', 'missing-glyphs'],
    ['RenderError', 'footer-too-long'],
  ])('answers 422 render-refused for %s %s', async (name, code) => {
    const { preview } = await drafted({
      preview: { preview: () => Promise.reject(new FakeRenderError(name, code)) },
    });
    const res = await preview('?version=1');
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'render-refused', reason: code });
  });

  // S24-2: the preview has the export's time limit, so it answers the same 503.
  it('answers 503 render-timeout when the preview takes too long', async () => {
    const { preview } = await drafted({
      preview: {
        preview: () => Promise.reject(new FakeRenderError('RenderTimeoutError', 'render-timeout')),
      },
    });
    const res = await preview('?version=1');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'render-timeout' });
  });

  it.each([
    ['PdfTooLargeError', 'pdf-too-large'],
    ['PreviewTooLargeError', 'preview-too-large'],
  ])('answers 500 preview-failed for the %s ceiling', async (name, code) => {
    const { preview } = await drafted({
      preview: { preview: () => Promise.reject(new FakeRenderError(name, code)) },
    });
    const res = await preview('?version=1');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'preview-failed' });
  });

  it('answers 500 preview-failed for any other failure, with a fixed code only', async () => {
    const { preview } = await drafted({
      preview: {
        preview: () => Promise.reject(new FakeRenderError('RenderError', 'page-overflow')),
      },
    });
    const res = await preview('?version=1');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'preview-failed' });
    const { preview: other } = await drafted({
      preview: { preview: () => Promise.reject(new Error('Opstaan label in a message')) },
    });
    const second = await other('?version=1');
    expect(second.statusCode).toBe(500);
    expect(second.body).not.toContain('Opstaan');
  });

  it('answers 404 for an unknown routine and for another parent child', async () => {
    const { app, child, other, preview } = await drafted();
    const unknown = await app.inject({
      method: 'GET',
      url: `/v1/children/${child.id}/routines/${randomUUID()}/preview?version=1`,
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: 'routine-not-found' });
    expect((await preview('?version=1', other.id)).statusCode).toBe(404);
  });

  it('asks for a login first', async () => {
    const { app, child, versions, previewed } = await setup({ user: null });
    const routineId = randomUUID();
    await versions.create(
      { accountId: 'parent-a', childId: child.id, routineId },
      { id: routineId },
    );
    const res = await app.inject({
      method: 'GET',
      url: `/v1/children/${child.id}/routines/${routineId}/preview?version=1`,
    });
    expect(res.statusCode).toBe(401);
    expect(previewed).toHaveLength(0);
  });

  it('answers 503 preview-unavailable without a previewer', async () => {
    const { preview } = await drafted({ preview: null });
    const res = await preview('?version=1');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'preview-unavailable' });
  });
});

describe('export PDF (S-25)', () => {
  /** A drafted routine (version 1) of parent-a's child. */
  async function drafted(options: Parameters<typeof setup>[0] = {}) {
    const ctx = await setup(options);
    const res = await ctx.app.inject({
      method: 'POST',
      url: draftUrl(ctx.child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    const routineId = res.json<{ routine: { id: string } }>().routine.id;
    const exportPdf = (payload: unknown, opts: { childId?: string; origin?: boolean } = {}) =>
      ctx.app.inject({
        method: 'POST',
        url: `/v1/children/${opts.childId ?? ctx.child.id}/routines/${routineId}/exports`,
        headers: opts.origin === false ? {} : headers,
        payload: payload as object,
      });
    return { ...ctx, routineId, exportPdf };
  }

  it('renders the stored version, stores the PDF and answers its signed URL', async () => {
    const { exportPdf, rendered, saved, child, routineId } = await drafted();
    const res = await exportPdf({ version: 1 });
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const { pdf } = res.json<{ pdf: { routineId: string; version: number; url: string } }>();
    expect(pdf).toMatchObject({ routineId, version: 1, pageCount: 2 });
    expect(pdf.url).toMatch(/^\/v1\/pdf-files\//);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toMatchObject({ id: routineId });
    expect(saved).toEqual([
      { key: { accountId: 'parent-a', childId: child.id }, routineId, version: 1, pdf: PDF },
    ]);
  });

  it('answers the stored PDF of the same version without rendering again', async () => {
    const { exportPdf, rendered, saved } = await drafted();
    await exportPdf({ version: 1 });
    const again = await exportPdf({ version: 1 });
    expect(again.statusCode).toBe(200);
    expect(rendered).toHaveLength(1);
    expect(saved).toHaveLength(1);
  });

  it('answers 409 with the latest version for an older one', async () => {
    const { exportPdf, app, child, routineId, rendered } = await drafted();
    await app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines/${routineId}/versions`,
      headers,
      payload: { baseVersion: 1, edit: { op: 'rename', stepId: 's1', label: 'Wakker worden' } },
    });
    const res = await exportPdf({ version: 1 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'version-conflict', version: 2 });
    expect(rendered).toHaveLength(0);
  });

  it.each([{}, { version: 0 }, { version: '1' }, { version: 1, title: 'x' }, []])(
    'refuses the body %j with invalid-version',
    async (body) => {
      const { exportPdf } = await drafted();
      const res = await exportPdf(body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid-version' });
    },
  );

  it.each([
    ['UnresolvedStepsError', 'unresolved-steps'],
    ['RenderError', 'paper-too-small'],
    ['PdfTooLargeError', 'pdf-too-large'],
    ['PhotoMissingError', 'photo-missing'],
  ])('answers 422 render-refused for %s %s', async (name, code) => {
    const { exportPdf, saved } = await drafted({
      exporter: { render: () => Promise.reject(new FakeRenderError(name, code)) },
    });
    const res = await exportPdf({ version: 1 });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'render-refused', reason: code });
    expect(saved).toHaveLength(0);
  });

  it('answers 503 render-timeout when the render takes too long', async () => {
    const { exportPdf } = await drafted({
      exporter: {
        render: () => Promise.reject(new FakeRenderError('RenderTimeoutError', 'render-timeout')),
      },
    });
    const res = await exportPdf({ version: 1 });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'render-timeout' });
  });

  it('answers 500 export-failed for any other failure, with a fixed code only', async () => {
    const { exportPdf } = await drafted({
      exporter: { render: () => Promise.reject(new Error('Opstaan label in a message')) },
    });
    const res = await exportPdf({ version: 1 });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'export-failed' });
    const failing = await drafted({
      pdfs: {
        find: async () => null,
        save: () => Promise.reject(new Error('Opstaan in a bucket error')),
        removeRoutinePdfs: async () => 0,
      },
    });
    const second = await failing.exportPdf({ version: 1 });
    expect(second.statusCode).toBe(500);
    expect(second.body).not.toContain('Opstaan');
  });

  it('answers 503 export-unavailable without the renderer or the PDF store', async () => {
    for (const options of [{ exporter: null }, { pdfs: null }]) {
      const { exportPdf } = await drafted(options);
      const res = await exportPdf({ version: 1 });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: 'export-unavailable' });
    }
  });

  it('needs our Origin, and the parent own child', async () => {
    const { exportPdf, other, rendered } = await drafted();
    expect((await exportPdf({ version: 1 }, { origin: false })).statusCode).toBe(403);
    expect((await exportPdf({ version: 1 }, { childId: other.id })).statusCode).toBe(404);
    expect(rendered).toHaveLength(0);
  });

  it('answers 403 consent-required without consent, before any render (S20-6)', async () => {
    const ctx = await setup({ consent: false });
    const routineId = randomUUID();
    const doc = {
      ...draft({ userId: 'parent-a', childId: ctx.child.id, locale: 'nl-BE', text: 'x' }).routine,
      id: routineId,
    };
    await ctx.versions.create({ accountId: 'parent-a', childId: ctx.child.id, routineId }, doc);
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/v1/children/${ctx.child.id}/routines/${routineId}/exports`,
      headers,
      payload: { version: 1 },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'consent-required' });
    expect(ctx.rendered).toHaveLength(0);
    expect(ctx.saved).toHaveLength(0);
  });
});

describe('photo as a step picture (S-26)', () => {
  const PHOTO = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
  const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

  async function drafted(options: Parameters<typeof setup>[0] = {}) {
    const ctx = await setup(options);
    const res = await ctx.app.inject({
      method: 'POST',
      url: draftUrl(ctx.child.id),
      headers,
      payload: { text: 'opstaan' },
    });
    const routineId = res.json<{ routine: { id: string } }>().routine.id;
    const url = `/v1/children/${ctx.child.id}/routines/${routineId}`;
    const edit = (payload: object) =>
      ctx.app.inject({ method: 'POST', url: `${url}/versions`, headers, payload });
    return { ...ctx, routineId, url, edit, draft: res };
  }

  type Answer = {
    routine: { steps: { symbol: unknown; match?: unknown }[] };
    photos: { photoId: string; url: string }[];
  };

  it('puts the parent own photo on a step, without symbol memory, and answers its URL', async () => {
    const { edit, picks, checked, photoChecks, child, versions, routineId } = await drafted({
      photos: [PHOTO],
    });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'set-photo', stepId: 's1', photoId: PHOTO },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json<Answer>();
    expect(body.routine.steps[0]).toMatchObject({
      symbol: { kind: 'photo', photoId: PHOTO },
      match: { method: 'parent-photo', confidence: 1 },
    });
    expect(body.photos).toEqual([{ photoId: PHOTO, url: `/signed/${PHOTO}` }]);
    expect(photoChecks).toEqual([
      { key: { accountId: 'parent-a', childId: child.id }, photoId: PHOTO },
    ]);
    // A photo is not a set symbol: no symbol memory, no set check (S23-9 owns those).
    expect(picks).toEqual([]);
    expect(checked).toEqual([]);
    const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
    expect(stored?.version).toBe(2);
  });

  it('answers the photo URLs on a read, and none without photo steps', async () => {
    const { app, edit, url, draft } = await drafted({ photos: [PHOTO] });
    expect(draft.json<Answer>().photos).toEqual([]);
    await edit({ baseVersion: 1, edit: { op: 'set-photo', stepId: 's2', photoId: PHOTO } });
    const read = await app.inject({ method: 'GET', url });
    expect(read.json<Answer>().photos).toEqual([{ photoId: PHOTO, url: `/signed/${PHOTO}` }]);
  });

  it('keeps the photo URLs when describing symbols fails (each view port fails alone)', async () => {
    const { app, edit, url } = await drafted({
      photos: [PHOTO],
      describeViews: () => Promise.reject(new Error('views down')),
    });
    await edit({ baseVersion: 1, edit: { op: 'set-photo', stepId: 's2', photoId: PHOTO } });
    const read = await app.inject({ method: 'GET', url });
    expect(read.statusCode).toBe(200);
    expect(read.json<Answer & { symbols: unknown[] }>()).toMatchObject({
      symbols: [],
      photos: [{ photoId: PHOTO, url: `/signed/${PHOTO}` }],
    });
  });

  it('refuses a photo the child does not have and stores nothing', async () => {
    const { edit, versions, child, routineId } = await drafted({ photos: [PHOTO] });
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'set-photo', stepId: 's1', photoId: OTHER },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'photo-not-found' });
    const stored = await versions.latest({ accountId: 'parent-a', childId: child.id, routineId });
    expect(stored?.version).toBe(1);
  });

  it('answers 503 photos-unavailable for set-photo without the photo port', async () => {
    const { edit } = await drafted();
    const res = await edit({
      baseVersion: 1,
      edit: { op: 'set-photo', stepId: 's1', photoId: PHOTO },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'photos-unavailable' });
  });

  it('names a deleted photo when the preview cannot print it', async () => {
    const missing = Object.assign(new Error('photo-missing'), {
      name: 'PhotoMissingError',
      code: 'photo-missing',
    });
    const { app, url } = await drafted({ preview: { preview: () => Promise.reject(missing) } });
    const res = await app.inject({ method: 'GET', url: `${url}/preview?version=1` });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'render-refused', reason: 'photo-missing' });
  });
});

describe('routines without the pipeline', () => {
  it('answers 503 routines-unavailable for the preview route too', async () => {
    const res = await buildApp().inject({
      method: 'GET',
      url: '/v1/children/x/routines/y/preview?version=1',
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'routines-unavailable' });
  });

  it('answers 503 routines-unavailable for both routes', async () => {
    const app = buildApp();
    const a = await app.inject({
      method: 'POST',
      url: draftUrl('x'),
      headers,
      payload: { text: 'opstaan' },
    });
    const b = await app.inject({
      method: 'PUT',
      url: pickUrl('x', 'daily.rest'),
      headers,
      payload: {},
    });
    const c = await app.inject({
      method: 'POST',
      url: '/v1/children/x/routines/y/versions',
      headers,
      payload: {},
    });
    expect([a.statusCode, b.statusCode, c.statusCode]).toEqual([503, 503, 503]);
    expect(c.json()).toEqual({ error: 'routines-unavailable' });
    expect(a.json()).toEqual({ error: 'routines-unavailable' });
    expect(b.json()).toEqual({ error: 'routines-unavailable' });
  });
});
