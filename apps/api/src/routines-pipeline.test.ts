// The routines pipeline server.ts loads (S22-2, S24-2, S25-1, S30-6, S13-14, S09-11), on the
// fixture symbol set in memory: no PostgreSQL, no bucket, no model and no network. The LLM
// router is built but never called here (the drafts and patch proposals need the model; the
// retrieval integration test drives them with a fake provider).
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemorySymbolEmbeddingStore } from '@picto/symbols';
import { createFakeEmbedder, MemorySymbolChoiceStore } from '@picto/retrieval/testing';
import { buildVectorIndex, loadRetrievalConfig } from '@picto/retrieval';
import { createInMemoryParseCache, createInMemoryQuotaStore } from '@picto/llm';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../../../packages/renderer/src/testing/examples.js';
import {
  loadTestLibrary,
  type TestLibrary,
} from '../../../packages/renderer/src/testing/fixture-library.js';
import { isPipelineConfigError, type RoutinesPipelineInputs } from './compose-routines.js';
import type { S3Config } from './config.js';
import { PROVIDERS_CONFIG_PATH } from './modules/llm/index.js';
import { buildRoutinesPipeline, llmLogLine, type PipelineOverrides } from './routines-pipeline.js';

const s3: S3Config = {
  endpoint: 'http://127.0.0.1:59000',
  region: 'eu-west-1',
  accessKeyId: 'test',
  secretAccessKey: 'test',
  buckets: { symbols: 'symbols', private: 'private' },
};

let lib: TestLibrary;
let choices: MemorySymbolChoiceStore;

beforeAll(async () => {
  lib = await loadTestLibrary();
  choices = new MemorySymbolChoiceStore();
  choices.addChild('parent-a', 'child-a');
});

function inputs(over: Partial<RoutinesPipelineInputs> = {}) {
  const logs: string[] = [];
  const value: RoutinesPipelineInputs = {
    providersConfigPath: PROVIDERS_CONFIG_PATH,
    clearance: { cleared: [], hosts: {} },
    accounts: { symbolChoices: choices, nonEuOptIns: { nonEuAllowed: async () => false } },
    photo: () => Promise.reject(new Error('no photos in this test')),
    // Every part that reads the pool is replaced by an override.
    pool: undefined as never,
    s3,
    set: lib.set,
    embeddings: undefined,
    log: (line) => logs.push(line),
    llmTotalMax: 1000,
    ...over,
  };
  return { value, logs };
}

const fixtures = (over: PipelineOverrides = {}): PipelineOverrides => ({
  repo: lib.repo,
  embeddingStore: new MemorySymbolEmbeddingStore(),
  symbolAsset: lib.assets.symbolAsset,
  // The PostgreSQL store is tested in pg-quota-store.test.ts.
  quota: createInMemoryQuotaStore({ limits: { llm: { max: 200, windowMs: 86_400_000 } } }),
  ...over,
});

const asDocument = (routine: unknown) => routine as Record<string, unknown>;

describe('buildRoutinesPipeline', () => {
  it('previews the real PDF and exports it, through the S24-2 guards', async () => {
    const pipeline = await buildRoutinesPipeline(inputs().value, fixtures());
    const ochtend = asDocument(lib.rebind(await loadExample('nl-BE-ochtend.routine.json')));
    const preview = await pipeline.preview.preview(ochtend);
    expect(preview.pages).toHaveLength(preview.pageCount);
    const png = Buffer.from(preview.pages[0]!);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([794, 1123]);
    const exported = await pipeline.exporter.render(ochtend);
    expect(Buffer.from(exported.pdf.subarray(0, 5)).toString('latin1')).toBe('%PDF-');
    expect(exported.pageCount).toBe(preview.pageCount);
  });

  it('logs that quota counts are in the database and that there is no total deadline', async () => {
    const { value, logs } = inputs();
    await buildRoutinesPipeline(value, fixtures());
    expect(logs).toContain(
      'api: LLM quota counts are in the database (S11-1); no total request deadline (S11-10)',
    );
    expect(logs).toContain(
      'api: drafts answer retrieval-unavailable (needs PICTO_EMBEDDINGS_BASE_URL)',
    );
  });

  it('purges an account from both harness caches (S-33)', async () => {
    const purged: string[] = [];
    const cache = (name: string) => ({
      ...createInMemoryParseCache(),
      purgeAccount: (id: string) => void purged.push(`${name}:${id}`),
    });
    const pipeline = await buildRoutinesPipeline(
      inputs().value,
      fixtures({ parseCache: cache('parse'), patchCache: cache('patch') }),
    );
    pipeline.purgeAccount?.('parent-a');
    expect(purged).toEqual(['parse:parent-a', 'patch:parent-a']);
  });

  it('without embeddings, retrieval refuses as stale (503 retrieval-unavailable)', async () => {
    const pipeline = await buildRoutinesPipeline(inputs().value, fixtures());
    const resolving = pipeline.patches.resolve({
      userId: 'parent-a',
      childId: 'child-a',
      locale: 'nl-BE',
      steps: [{ id: 's1', conceptId: 'hygiene.brush-teeth', label: 'tanden poetsen' }],
    });
    await expect(resolving).rejects.toMatchObject({ name: 'VectorIndexStaleError' });
  });

  it('matches steps with the retriever over the vector index and child memory (S09-11)', async () => {
    const embedder = createFakeEmbedder();
    const embeddingStore = new MemorySymbolEmbeddingStore();
    await buildVectorIndex({
      source: lib.repo,
      store: embeddingStore,
      embedder,
      set: lib.set,
      config: await loadRetrievalConfig(),
      locales: ['nl-BE'],
    });
    const pipeline = await buildRoutinesPipeline(
      inputs().value,
      fixtures({ embedder, embeddingStore }),
    );
    const [step] = await pipeline.patches.resolve({
      userId: 'parent-a',
      childId: 'child-a',
      locale: 'nl-BE',
      steps: [{ id: 's1', conceptId: 'hygiene.brush-teeth', label: 'tanden poetsen' }],
    });
    expect(step).toMatchObject({ id: 's1' });
  });

  // Demo dry run (W-11): records key their keywords by full tag ("nl-BE"), so a lookup by
  // language only named every step and candidate by its symbol ID.
  it('names symbols by their first keyword in the locale, with no image URL yet (S22-4, W-11)', async () => {
    const pipeline = await buildRoutinesPipeline(inputs().value, fixtures());
    const ref = { setId: lib.set.setId, setVersion: lib.set.setVersion, symbolId: 'daily--get-up' };
    expect((await lib.repo.getSymbol(ref))?.keywords).toMatchObject({
      'nl-BE': ['Opstaan', 'uit bed komen'],
    });
    const [view] = await pipeline.symbolViews.describe([ref], 'nl-BE');
    expect(view).toEqual({ ref, name: 'Opstaan', imageUrl: null });
  });

  it('logs router records with the listed ID and timing keys only (ANL-01)', () => {
    const record = {
      event: 'llm_call',
      provider: 'self-hosted',
      label: 'Opstaan',
    } as unknown as Parameters<typeof llmLogLine>[0];
    const line = llmLogLine(record);
    expect(line).toMatch(/^api: llm \{/);
    expect(line).toContain('"provider":"self-hosted"');
    expect(line).not.toContain('Opstaan');
  });

  // S13-14: the router gets the gate's clearance, so an enabled hosted fallback that the gate
  // did not clear stops the pipeline (and with it the routines) at start.
  it('refuses an enabled hosted fallback without clearance', async () => {
    const config = JSON.parse(readFileSync(PROVIDERS_CONFIG_PATH, 'utf8')) as {
      fallbacks: { id: string; enabled: boolean; models: Record<string, string> }[];
    };
    config.fallbacks[0] = { ...config.fallbacks[0]!, enabled: true, models: { 'nl-BE': 'm' } };
    const path = join(mkdtempSync(join(tmpdir(), 'picto-providers-')), 'providers.json');
    writeFileSync(path, JSON.stringify(config));
    await expect(
      buildRoutinesPipeline(inputs({ providersConfigPath: path }).value, fixtures()),
    ).rejects.toSatisfy(isPipelineConfigError);
    // The same file builds once the gate clears that provider: the clearance decides.
    const cleared = inputs({
      providersConfigPath: path,
      clearance: { cleared: [config.fallbacks[0]!.id], hosts: {} },
    });
    await expect(buildRoutinesPipeline(cleared.value, fixtures())).resolves.toBeDefined();
  });
});
