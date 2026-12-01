// S-22 end to end without a model or network: the API routine routes with the real harness
// (packages/llm, fake provider through the real router), the real retriever and the real
// symbol memory (S-10) on the in-memory test set. Typed text gives steps with symbols; an
// unresolved step has 3 candidates; a pick goes through the pick route into child memory,
// and the next draft that names that concept is answered from child memory.
// The test lives here because the API cannot type-check the packages/llm and
// packages/retrieval source (S05-11); it imports the API modules by relative path, like
// pg-memory.integration.test.ts. Run with `pnpm turbo run test --force` (S21-8 d).
import { cldrLocaleFormats } from '@picto/i18n';
import {
  MemorySymbolEmbeddingStore,
  createSymbolLibrary,
  type SymbolLibrary,
} from '@picto/symbols';
import { buildApp } from '../../../apps/api/src/app.js';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_INPUT_CHARS,
  MAX_INSTRUCTION_CHARS as HARNESS_INSTRUCTION_CHARS,
  createRoutineDrafts,
  createRoutinePatches,
} from '../../llm/src/index.js';
import { testPatcher } from '../../llm/src/testing/edit-patch-harness.js';
import { createFakeProvider, type FakeLlmProvider } from '../../llm/src/testing/index.js';
import { lukasParser } from '../../llm/src/testing/lukas-harness.js';
import { loadMvpVocabulary } from '../../llm/src/testing/vocabulary.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  routineVersionStore,
  type AuthUser,
} from '../../../apps/api/src/modules/accounts/index.js';
import {
  MAX_INSTRUCTION_CHARS,
  MAX_TEXT_CHARS,
  type SymbolViewPort,
} from '../../../apps/api/src/modules/routines/index.js';
import {
  createPgSymbolUseCheck,
  keywordsFor,
} from '../../../apps/api/src/modules/symbols/index.js';
import { parseRetrievalConfig } from './config.js';
import { buildKeywordIndex } from './keyword.js';
import { createRetriever } from './match.js';
import { createSymbolMemory } from './memory.js';
import { createFakeEmbedder } from './testing/fake-embedder.js';
import { profileCorpus, type TestCorpus } from './testing/corpus.js';
import { MemorySymbolChoiceStore } from './testing/symbol-choices.js';
import { buildVectorIndex, openVectorIndex } from './vector.js';

const PUBLIC_URL = 'http://localhost:5173';
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-be',
  createdAt: new Date(0),
  lastLoginAt: null,
};

const config = parseRetrievalConfig({
  status: 'placeholder',
  hybrid: { keywordWeight: 0.6, vectorWeight: 0.4 },
  confidenceThreshold: 0.7,
  candidatePool: 20,
  embedding: { queryPrefix: '', documentPrefix: '' },
});

/** Display data from the symbol records: the first keyword in the locale, no image yet. */
function symbolViews(library: SymbolLibrary): SymbolViewPort {
  return {
    async describe(refs, locale) {
      return Promise.all(
        refs.map(async (ref) => {
          const record = await library.get(ref);
          const name = keywordsFor(record.keywords, locale)[0] ?? ref.symbolId;
          return { ref, name, imageUrl: null };
        }),
      );
    },
  };
}

// parse-steps 1.1.0 (active) asks for `source`, the parent's words per step.
const stage1 = (
  steps: { intent: string; conceptHint: string | null; source: string; time: string | null }[],
) => ({
  content: JSON.stringify({
    steps: steps.map((s) => ({ ...s, notes: null })),
    partOfDay: 'morning',
    layoutSuggestion: null,
  }),
});
const stage2 = (labels: string[]) => ({ content: JSON.stringify({ title: 'Ochtend', labels }) });

interface Candidate {
  conceptId: string;
  symbol: { kind: 'set'; setId: string; setVersion: string; symbolId: string };
}
interface DraftAnswer {
  routine: {
    locale: string;
    steps: {
      conceptId: string;
      label: string;
      time?: string;
      symbol: { kind: string; symbolId?: string };
      match: { method: string; candidates?: Candidate[] };
    }[];
  };
  symbols: { ref: { symbolId: string }; name: string; imageUrl: string | null }[];
}

describe('routine drafts through the API routes (S-22)', () => {
  let corpus: TestCorpus;
  let provider: FakeLlmProvider;
  let app: ReturnType<typeof buildApp>;
  let childId: string;
  /** A second child of the parent, with a child memory of its own. */
  let freshChild: () => Promise<string>;

  beforeAll(async () => {
    corpus = await profileCorpus();
    const { set, repo } = corpus;
    const library = createSymbolLibrary(repo);
    const embeddings = new MemorySymbolEmbeddingStore();
    const vectorArgs = {
      source: repo,
      store: embeddings,
      embedder: createFakeEmbedder(),
      set,
      config,
    };
    await buildVectorIndex({ ...vectorArgs, locales: ['nl-BE'] });

    const db = memoryAccountsDatabase();
    const children = childProfileStore({ kind: 'memory', db });
    const child = await children.create(parent.id, { nickname: 'Lukas', ageBand: null });
    await children.recordConsent(parent.id, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    childId = child.id;

    const choices = new MemorySymbolChoiceStore();
    choices.addChild(parent.id, child.id);
    freshChild = async () => {
      const other = await children.create(parent.id, { nickname: 'Mila', ageBand: null });
      await children.recordConsent(parent.id, other.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
      choices.addChild(parent.id, other.id);
      return other.id;
    };
    const memory = createSymbolMemory({ store: choices, symbols: library });
    const retriever = createRetriever({
      set,
      keyword: await buildKeywordIndex(repo, set),
      vectors: await openVectorIndex(vectorArgs),
      config,
      memory,
    });

    provider = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const selfHosted = {
      baseUrl: 'http://127.0.0.1:51434/v1',
      model: 'dev-model:7b',
      timeoutMs: 1000,
    };
    const parser = await lukasParser(provider, selfHosted);
    const patcher = await testPatcher(provider, selfHosted);
    app = buildApp({
      routines: {
        service: createFakeAuthService(parent),
        children,
        publicUrl: PUBLIC_URL,
        textLocale: (locale) => locale === 'nl-BE',
        drafts: createRoutineDrafts({
          parser,
          matcher: retriever,
          setId: set.setId,
          paper: (locale) => ({
            size: cldrLocaleFormats(locale).paperSize,
            orientation: 'portrait',
          }),
        }),
        symbolViews: symbolViews(library),
        memory,
        // Outside a release profile the check never queries the licence (its own tests do).
        symbolUse: createPgSymbolUseCheck(() => Promise.reject(new Error('no query')), {
          release: false,
          enabledSets: [set],
        }),
        versions: routineVersionStore({ kind: 'memory', db }),
        patches: createRoutinePatches({ patcher, matcher: retriever, setId: set.setId }),
      },
    });
  });

  it('keeps the route text limits equal to the harness limits', () => {
    expect(MAX_TEXT_CHARS).toBe(MAX_INPUT_CHARS);
    expect(MAX_INSTRUCTION_CHARS).toBe(HARNESS_INSTRUCTION_CHARS);
  });

  const draft = (text: string) =>
    app.inject({
      method: 'POST',
      url: `/v1/children/${childId}/routines/drafts`,
      headers: { origin: PUBLIC_URL },
      payload: { text },
    });

  it('drafts, offers 3 candidates, stores a pick and answers from child memory next time', async () => {
    // An intent with no concept and a label no symbol keyword matches: unresolved.
    provider.script(
      stage1([
        { intent: 'practise piano', conceptHint: null, source: 'piano oefenen', time: '07:30' },
      ]),
      stage2(['Piano oefenen']),
    );
    const first = await draft('piano oefenen om half acht');
    expect(first.statusCode).toBe(200);
    const body = first.json<DraftAnswer>();
    expect(body.routine.locale).toBe('nl-BE');
    const [step] = body.routine.steps;
    expect(step?.label).toBe('Piano oefenen');
    expect(step?.time).toBe('07:30');
    expect(step?.symbol).toEqual({ kind: 'unresolved' });
    const candidates = step?.match.candidates ?? [];
    expect(candidates).toHaveLength(3);
    // Every candidate symbol has display data with a name in the locale, not its ID (W-11).
    for (const c of candidates) {
      const view = body.symbols.find((s) => s.ref.symbolId === c.symbol.symbolId);
      expect(view?.name).toBeTruthy();
      expect(view?.name).not.toBe(c.symbol.symbolId);
    }

    const picked = candidates[1];
    if (!picked) throw new Error('no candidate');
    const pick = await app.inject({
      method: 'PUT',
      url: `/v1/children/${childId}/symbols/${picked.conceptId}`,
      headers: { origin: PUBLIC_URL },
      payload: {
        symbol: {
          setId: picked.symbol.setId,
          setVersion: picked.symbol.setVersion,
          symbolId: picked.symbol.symbolId,
        },
      },
    });
    expect(pick.statusCode).toBe(204);

    // The model now names the picked concept: child memory answers with the picked symbol.
    provider.script(
      stage1([
        {
          intent: 'practise piano',
          conceptHint: picked.conceptId,
          source: 'piano oefenen',
          time: null,
        },
      ]),
      stage2(['Piano oefenen']),
    );
    const second = await draft('piano oefenen');
    expect(second.statusCode).toBe(200);
    const [again] = second.json<DraftAnswer>().routine.steps;
    expect(again?.match.method).toBe('child-memory');
    expect(again?.symbol).toMatchObject({ kind: 'set', symbolId: picked.symbol.symbolId });
  });

  it('stores the real draft as version 1 and a swap to a candidate as version 2 (S-23)', async () => {
    provider.script(
      stage1([
        { intent: 'practise piano', conceptHint: null, source: 'piano oefenen', time: null },
      ]),
      stage2(['Piano oefenen']),
    );
    // Text of its own: the harness cache would answer an earlier parse of the same text.
    const res = await draft('piano oefenen voor het slapen');
    const body = res.json<DraftAnswer & { version: number; routine: { id: string } }>();
    expect(body.version).toBe(1);
    const [candidate] = body.routine.steps[0]?.match.candidates ?? [];
    if (!candidate) throw new Error('no candidate');
    const { setId, setVersion, symbolId } = candidate.symbol;
    const symbol = { setId, setVersion, symbolId };
    const edit = (payload: object) =>
      app.inject({
        method: 'POST',
        url: `/v1/children/${childId}/routines/${body.routine.id}/versions`,
        headers: { origin: PUBLIC_URL },
        payload,
      });
    const swapped = await edit({
      baseVersion: 1,
      edit: { op: 'swap', stepId: 's1', conceptId: candidate.conceptId, symbol },
    });
    expect(swapped.statusCode).toBe(201);
    const answer = swapped.json<DraftAnswer & { version: number }>();
    expect(answer.version).toBe(2);
    expect(answer.routine.steps[0]).toMatchObject({
      conceptId: candidate.conceptId,
      symbol: candidate.symbol,
      match: { method: 'parent-pick' },
    });
    expect(answer.symbols.map((s) => s.ref.symbolId)).toEqual([symbol.symbolId]);

    // An unknown symbol of the enabled set is refused by the real symbol memory.
    const unknown = await edit({
      baseVersion: 2,
      edit: {
        op: 'swap',
        stepId: 's1',
        conceptId: candidate.conceptId,
        symbol: { ...symbol, symbolId: 'no-such-symbol' },
      },
    });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json()).toEqual({ error: 'symbol-not-enabled' });
    // A set version that is not enabled is refused before child memory; nothing is stored.
    const notEnabled = await edit({
      baseVersion: 2,
      edit: {
        op: 'swap',
        stepId: 's1',
        conceptId: candidate.conceptId,
        symbol: { ...symbol, setVersion: '0.0.1' },
      },
    });
    expect(notEnabled.statusCode).toBe(422);
    expect(notEnabled.json()).toEqual({ error: 'symbol-not-enabled' });
    const next = await edit({
      baseVersion: 2,
      edit: { op: 'rename', stepId: 's1', label: 'Piano spelen' },
    });
    expect(next.json<{ version: number }>().version).toBe(3);
  });

  // ADR-0084 (S23-9): the step keeps its concept, and the next parse of that concept for this
  // child answers from child memory with the picture the parent chose (PIC-04 order).
  it('a swap to a picture of another concept keeps the concept and sticks next time', async () => {
    const records = await corpus.repo.listMappings(corpus.set.setId, corpus.set.setVersion);
    const [a, b] = records.filter(
      (m, i, all) => all.findIndex((x) => x.conceptId === m.conceptId) === i,
    );
    if (!a || !b) throw new Error('test set needs two concepts');
    const script = (text: string) => {
      provider.script(
        stage1([{ intent: 'step', conceptHint: a.conceptId, source: text, time: null }]),
        stage2(['Stap']),
      );
      return draft(text);
    };
    const res = await script('eerste stap');
    expect(res.statusCode).toBe(200);
    const body = res.json<DraftAnswer & { routine: { id: string } }>();
    // S23b-0 option (c): the step's concept is the hint, the key match() reads child memory by.
    expect(body.routine.steps[0]).toMatchObject({ conceptId: a.conceptId, conceptFromHint: true });

    const other = { ...corpus.set, symbolId: b.symbolId };
    const swapped = await app.inject({
      method: 'POST',
      url: `/v1/children/${childId}/routines/${body.routine.id}/versions`,
      headers: { origin: PUBLIC_URL },
      payload: {
        baseVersion: 1,
        edit: { op: 'swap', stepId: 's1', conceptId: b.conceptId, symbol: other },
      },
    });
    expect(swapped.statusCode).toBe(201);
    expect(swapped.json<DraftAnswer>().routine.steps[0]).toMatchObject({
      conceptId: a.conceptId,
      label: 'Stap',
      symbol: { kind: 'set', symbolId: b.symbolId },
    });

    const again = await script('tweede stap');
    const [step] = again.json<DraftAnswer>().routine.steps;
    expect(step?.conceptId).toBe(a.conceptId);
    expect(step?.match.method).toBe('child-memory');
    expect(step?.symbol).toMatchObject({ kind: 'set', symbolId: b.symbolId });
  });

  // S23b-0 option (c): the hint says brush teeth, but retrieval resolves "Handen wassen" to
  // wash-hands (the hint does not steer scoring, S12-8). A swap to a picture of a third concept
  // is stored on the step but not remembered: under wash-hands it would show for every real
  // hand-washing step, and under brush-teeth the step's concept would not match the picture.
  it('does not remember a swap to another concept when retrieval chose the step concept', async () => {
    const records = await corpus.repo.listMappings(corpus.set.setId, corpus.set.setVersion);
    const symbolOf = (conceptId: string) => {
      const found = records.find((m) => m.conceptId === conceptId);
      if (!found) throw new Error(`test set has no symbol for ${conceptId}`);
      return found.symbolId;
    };
    const breakfast = { ...corpus.set, symbolId: symbolOf('meal.breakfast') };
    const handsSymbol = symbolOf('hygiene.wash-hands');
    // A child of its own: the first test remembered a wash-hands pick for the other child.
    const kid = await freshChild();
    const script = (conceptHint: string, text: string) => {
      provider.script(
        stage1([{ intent: 'wash hands', conceptHint, source: text, time: null }]),
        stage2(['Handen wassen']),
      );
      return app.inject({
        method: 'POST',
        url: `/v1/children/${kid}/routines/drafts`,
        headers: { origin: PUBLIC_URL },
        payload: { text },
      });
    };

    const res = await script('hygiene.brush-teeth', 'handen wassen na het spelen');
    expect(res.statusCode).toBe(200);
    const body = res.json<DraftAnswer & { routine: { id: string } }>();
    const [step] = body.routine.steps;
    expect(step).toMatchObject({
      conceptId: 'hygiene.wash-hands',
      symbol: { kind: 'set', symbolId: handsSymbol },
      match: { method: 'hybrid-retrieval' },
    });
    expect(step).not.toHaveProperty('conceptFromHint');

    const swapped = await app.inject({
      method: 'POST',
      url: `/v1/children/${kid}/routines/${body.routine.id}/versions`,
      headers: { origin: PUBLIC_URL },
      payload: {
        baseVersion: 1,
        edit: { op: 'swap', stepId: 's1', conceptId: 'meal.breakfast', symbol: breakfast },
      },
    });
    expect(swapped.statusCode).toBe(201);
    expect(swapped.json<DraftAnswer>().routine.steps[0]).toMatchObject({
      conceptId: 'hygiene.wash-hands',
      symbol: { kind: 'set', symbolId: breakfast.symbolId },
      match: { method: 'parent-pick' },
    });

    // Next drafts are unaffected: neither a real hand-washing step nor the same remap gets
    // the breakfast picture from child memory.
    for (const [hint, text] of [
      ['hygiene.wash-hands', 'handen wassen voor het eten'],
      ['hygiene.brush-teeth', 'handen wassen na de les'],
    ] as const) {
      const next = await script(hint, text);
      const [again] = next.json<DraftAnswer>().routine.steps;
      expect(again?.match.method).toBe('hybrid-retrieval');
      expect(again?.symbol).toMatchObject({ kind: 'set', symbolId: handsSymbol });
    }
  });

  it('remembers a pick of another concept for the child, but not as the account default', async () => {
    const records = await corpus.repo.listMappings(corpus.set.setId, corpus.set.setVersion);
    const [a, b] = records.filter(
      (m, i, all) => all.findIndex((x) => x.conceptId === m.conceptId) === i,
    );
    if (!a || !b) throw new Error('test set needs two concepts');
    const pick = (body: object) =>
      app.inject({
        method: 'PUT',
        url: `/v1/children/${childId}/symbols/${a.conceptId}`,
        headers: { origin: PUBLIC_URL },
        payload: body,
      });
    const symbol = { ...corpus.set, symbolId: b.symbolId };
    expect((await pick({ symbol })).statusCode).toBe(204);
    const asDefault = await pick({ symbol, markAccountDefault: true });
    expect(asDefault.statusCode).toBe(422);
    expect(asDefault.json()).toEqual({ error: 'symbol-not-for-concept' });
    const disabled = await pick({ symbol: { ...symbol, setVersion: '0.0.1' } });
    expect(disabled.statusCode).toBe(422);
    expect(disabled.json()).toEqual({ error: 'symbol-not-enabled' });
  });

  // S-30: edit by instruction end to end. The real edit-patch harness (fake provider, SYNTHETIC
  // answer) proposes a patch, the real retriever finds the new step's picture, and the apply
  // stores version 2 with the untouched step byte-identical.
  it('proposes a patch as a diff and applies it as the next version (S-30)', async () => {
    const mvp = new Set((await loadMvpVocabulary()).concepts.map((c) => c.id));
    const records = await corpus.repo.listMappings(corpus.set.setId, corpus.set.setVersion);
    const [a, b] = records
      .filter((m) => mvp.has(m.conceptId))
      .filter((m, i, all) => all.findIndex((x) => x.conceptId === m.conceptId) === i);
    if (!a || !b) throw new Error('test set needs two MVP concepts');
    provider.script(
      // Text no other test drafts, so the parse cache cannot answer and leave the script unused.
      stage1([
        { intent: 'step', conceptHint: a.conceptId, source: 'stap voor de patch', time: null },
      ]),
      stage2(['Stap']),
    );
    const drafted = await draft('stap voor de patch');
    expect(drafted.statusCode).toBe(200);
    const routineId = drafted.json<{ routine: { id: string } }>().routine.id;
    const url = `/v1/children/${childId}/routines/${routineId}/patches`;

    const step = { id: 's2', conceptId: b.conceptId, label: 'Nieuwe stap', time: '16:00' };
    // The model names the place (edit-patch@1.1.0); the API answers the routine-patch form.
    const ops = [{ op: 'add', afterStepId: 's1', step }];
    provider.script({
      content: JSON.stringify({ ops: [{ op: 'add', place: { after: 's1' }, step }] }),
    });
    const proposed = await app.inject({
      method: 'POST',
      url,
      headers: { origin: PUBLIC_URL },
      payload: { baseVersion: 1, instruction: 'zelfde, maar daarna een nieuwe stap om 16 uur' },
    });
    expect(proposed.statusCode).toBe(200);
    const proposal = proposed.json<{
      patch: { schemaVersion: string; ops: unknown[] };
      proposalId: string;
      routine: { steps: { id: string; conceptId: string; symbol: { kind: string } }[] };
    }>();
    expect(proposal.patch).toEqual({ schemaVersion: '1.0.0', baseRoutineId: routineId, ops });
    expect(proposal.routine.steps.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(proposal.routine.steps[1]?.symbol.kind).not.toBe('photo');

    const before = drafted.json<{ routine: { steps: unknown[] } }>().routine.steps[0];
    const applied = await app.inject({
      method: 'POST',
      url: `${url}/apply`,
      headers: { origin: PUBLIC_URL },
      payload: { baseVersion: 1, patch: proposal.patch, proposalId: proposal.proposalId },
    });
    expect(applied.statusCode).toBe(201);
    const stored = applied.json<{
      version: number;
      routine: { steps: unknown[]; provenance: unknown };
    }>();
    expect(stored.version).toBe(2);
    expect(JSON.stringify(stored.routine.steps[0])).toBe(JSON.stringify(before));
    expect(stored.routine.steps[1]).toEqual(proposal.routine.steps[1]);
    expect(stored.routine.provenance).toEqual({
      inputMode: 'edit-instruction',
      promptId: 'edit-patch@1.1.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model:7b',
      leftEu: false,
    });
  });
});
