import { beforeAll, describe, expect, it } from 'vitest';
import { createInMemoryParseCache, type ParseCache } from './cache.js';
import type { ProvidersConfig } from './config.js';
import {
  LlmAbortedError,
  LlmInputError,
  LlmNoEligibleProviderError,
  LlmOutputInvalidError,
  LlmProviderError,
  LlmUnavailableError,
} from './errors.js';
import { checkLocaleTerms, createStepParser, type StepParser } from './harness.js';
import type { LlmLogRecord } from './logging.js';
import { loadPrompt, type LoadedPrompt } from './prompts.js';
import { createInMemoryQuotaStore } from './quota.js';
import {
  createLlmRouter,
  routeTargets,
  type NonEuOptInReader,
  type RouteContext,
} from './router.js';
import { createFakeProvider, type FakeLlmProvider } from './testing/fake-provider.js';
import type { ProviderCapabilities, Region } from './types.js';
import { loadMvpVocabulary } from './testing/vocabulary.js';
import {
  conceptTermIndex,
  normaliseTerm,
  termsFor,
  vocabularyFromConceptList,
  type ConceptVocabulary,
} from './vocabulary.js';

// S-12: two-stage parsing (LLM-06) with schema enforcement and one retry (LLM-04),
// temperature 0 and seed (LLM-07), the cache (LLM-07), provenance (LLM-06, PRV-04) and the
// closed vocabulary (LLM-09). Fake providers only, through the real router; no network.

const DAY = 86_400_000;
const ctx: RouteContext = { userId: 'acct-1', locale: 'nl-BE' };
const TEXT = 'Ochtend voor Lukas: opstaan, tanden poetsen';

const vocabulary: ConceptVocabulary = vocabularyFromConceptList({
  version: '1.0.0',
  concepts: [
    {
      id: 'daily.get-up',
      labels: {
        en: { label: 'Get up' },
        'nl-BE': { label: 'Opstaan', synonyms: ['uit bed komen'] },
      },
    },
    {
      id: 'daily.wake-up',
      labels: {
        en: { label: 'Wake up' },
        'nl-BE': { label: 'Wakker worden', synonyms: ['ontwaken'] },
      },
    },
    { id: 'hygiene.brush-teeth', labels: { en: { label: 'Brush teeth' } } },
  ],
});

const step = (
  intent: string,
  conceptHint: string | null,
  source: string,
  time: string | null = null,
) => ({ intent, conceptHint, source, time, notes: null });

const stage1 = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    steps: [
      step('get up', 'daily.get-up', 'opstaan', '07:00'),
      step('brush teeth', 'hygiene.brush-teeth', 'tanden poetsen'),
    ],
    partOfDay: 'morning',
    layoutSuggestion: null,
    ...overrides,
  });
const stage2 = (labels: string[] = ['Opstaan', 'Tanden poetsen'], title = 'Ochtend') =>
  JSON.stringify({ title, labels });

// Loaded at collection time, so the nested pair sweep below can be one test case per pair.
const mvpVocabulary = await loadMvpVocabulary();

let prompts: { parseSteps: LoadedPrompt; localiseLabels: LoadedPrompt };
beforeAll(async () => {
  prompts = {
    parseSteps: await loadPrompt('parse-steps'),
    localiseLabels: await loadPrompt('localise-labels'),
  };
});

function providersConfig(
  options: {
    mistral?: boolean;
    mistralRegion?: Region;
    selfModel?: string;
    selfModels?: Record<string, string>;
    selfThinking?: boolean;
    seed?: number;
  } = {},
): ProvidersConfig {
  return {
    seed: options.seed ?? 42,
    quota: { llm: { max: 100, windowMs: DAY } },
    selfHosted: {
      id: 'self-hosted',
      enabled: true,
      region: 'eu',
      models: options.selfModels ?? {
        'nl-BE': options.selfModel ?? 'dev-model:7b',
        'fr-BE': 'dev-model:7b',
      },
      baseUrl: 'http://127.0.0.1:51434/v1',
      timeoutMs: 1000,
      ...(options.selfThinking !== undefined && { thinking: options.selfThinking }),
    },
    fallbacks: options.mistral
      ? [
          {
            id: 'mistral',
            enabled: true,
            region: options.mistralRegion ?? 'non-eu',
            models: { 'nl-BE': 'hosted-model' },
          },
        ]
      : [],
  };
}

interface Setup {
  parser: StepParser;
  self: FakeLlmProvider;
  mistral: FakeLlmProvider;
  logs: LlmLogRecord[];
  cache: ParseCache;
}

function setup(
  options: {
    mistral?: boolean;
    /** Region of the mistral fake and its config entry (default non-eu). */
    mistralRegion?: Region;
    seed?: number;
    optIn?: boolean;
    /** Answer per opt-in read; overrides `optIn`. */
    optInAnswer?: () => boolean;
    selfModel?: string;
    selfModels?: Record<string, string>;
    selfThinking?: boolean;
    cache?: ParseCache;
    capabilities?: ProviderCapabilities;
    prompts?: typeof prompts | (() => Promise<typeof prompts>);
    vocabulary?: ConceptVocabulary;
  } = {},
): Setup {
  const cfg = providersConfig(options);
  const self = createFakeProvider({
    id: 'self-hosted',
    region: 'eu',
    ...(options.capabilities && { capabilities: options.capabilities }),
  });
  const mistral = createFakeProvider({ id: 'mistral', region: options.mistralRegion ?? 'non-eu' });
  const logs: LlmLogRecord[] = [];
  const optIns: NonEuOptInReader = {
    nonEuAllowed: async () =>
      options.optInAnswer ? options.optInAnswer() : options.optIn === true,
  };
  const router = createLlmRouter({
    config: cfg,
    providers: options.mistral ? [self, mistral] : [self],
    quota: createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } }),
    optIns,
    logger: { log: (r) => logs.push(r) },
    clearance: { cleared: options.mistral ? ['mistral'] : [], hosts: {} },
  });
  const cache = options.cache ?? createInMemoryParseCache();
  const parser = createStepParser({
    router,
    targets: (locale) => routeTargets(cfg, locale),
    cache,
    seed: cfg.seed,
    vocabulary: options.vocabulary ?? vocabulary,
    prompts: options.prompts ?? prompts,
  });
  return { parser, self, mistral, logs, cache };
}

const lastMessage = (p: FakeLlmProvider, call: number) => {
  const messages = p.calls[call]?.messages ?? [];
  return messages[messages.length - 1]?.content ?? '';
};

describe('two-stage parsing (LLM-06)', () => {
  it('parses in stage 1, localises in stage 2 and returns steps with labels', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(self.calls).toHaveLength(2);
    expect(parsed.steps).toEqual([
      {
        intent: 'get up',
        conceptHint: 'daily.get-up',
        hintSource: 'model',
        time: '07:00',
        label: 'Opstaan',
      },
      {
        intent: 'brush teeth',
        conceptHint: 'hygiene.brush-teeth',
        hintSource: 'model',
        time: null,
        label: 'Tanden poetsen',
      },
    ]);
    // The parent's words per step stay inside the harness.
    expect(JSON.stringify(parsed)).not.toContain('tanden poetsen');
    expect(parsed).toMatchObject({
      title: 'Ochtend',
      partOfDay: 'morning',
      layoutSuggestion: null,
    });
  });

  it('sends the concept list in the system prompt and the text only as JSON data', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    await parser.parse(ctx, { text: TEXT });
    const [system, ...rest] = self.calls[0]?.messages ?? [];
    expect(system?.role).toBe('system');
    expect(system?.content).toContain('hygiene.brush-teeth = "Brush teeth"');
    expect(system?.content).not.toContain('{{');
    expect(JSON.parse(rest[rest.length - 1]?.content ?? '')).toEqual({
      locale: 'nl-BE',
      text: TEXT,
    });
    // Few-shot examples from examples/nl-BE.jsonl come as user and assistant turns.
    expect(rest.some((m) => m.role === 'assistant')).toBe(true);
    // The request counts them, so a caching adapter caches up to them and not the text.
    expect(self.calls[0]?.fewShotMessages).toBe(rest.length - 1);
    expect(rest[rest.length - 2]?.role).toBe('assistant');
    // Stage 2 gets the parent's text and the stage 1 intents.
    expect(JSON.parse(lastMessage(self, 1))).toEqual({
      locale: 'nl-BE',
      text: TEXT,
      steps: [{ intent: 'get up' }, { intent: 'brush teeth' }],
    });
  });

  it('sends the closed vocabulary as an enum and a label count for constrained decoding', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    await parser.parse(ctx, { text: TEXT });
    const s1 = JSON.stringify(self.calls[0]?.responseSchema);
    expect(s1).toContain('"enum":["daily.get-up","daily.wake-up","hygiene.brush-teeth",null]');
    const s2 = self.calls[1]?.responseSchema?.schema as { properties: { labels: object } };
    expect(s2.properties.labels).toMatchObject({ minItems: 2, maxItems: 2 });
    expect(self.calls[0]?.maxTokens).toBe(prompts.parseSteps.maxTokens(0));
    // Stage 2 budget follows the request: two labels plus the title.
    expect(self.calls[1]?.maxTokens).toBe(prompts.localiseLabels.maxTokens(3));
  });

  it('normalises labels and title to NFC and trims them', async () => {
    const { parser, self } = setup();
    const nfd = 'Café drinken'.normalize('NFD');
    self.script(
      { content: stage1() },
      { content: stage2([` ${nfd}`, 'Tanden poetsen'], 'Ochtend ') },
    );
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.steps[0]?.label).toBe('Café drinken'.normalize('NFC'));
    expect(parsed.title).toBe('Ochtend');
  });

  it('refuses blank or overlong input before any provider call', async () => {
    const { parser, self } = setup();
    await expect(parser.parse(ctx, { text: ' \n\t ' })).rejects.toMatchObject({
      code: 'LLM_INPUT_INVALID',
      reason: 'empty',
    });
    await expect(parser.parse(ctx, { text: 'a'.repeat(4001) })).rejects.toBeInstanceOf(
      LlmInputError,
    );
    expect(self.calls).toHaveLength(0);
  });
});

describe('near-synonym concepts: local words in stage 1 (S12-1, parse-steps 1.1.0)', () => {
  // The live dev model answered "opstaan" with daily.wake-up and intent "wake up".
  const wokeUp = (source: string, conceptHint: string | null = 'daily.wake-up') =>
    stage1({
      steps: [
        step('wake up', conceptHint, source),
        step('brush teeth', 'hygiene.brush-teeth', 'tanden poetsen'),
      ],
    });

  it('sends the request locale label and synonyms next to each concept', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    await parser.parse(ctx, { text: TEXT });
    const system = self.calls[0]?.messages[0]?.content ?? '';
    expect(system).toContain('daily.get-up = "Get up" | nl-BE: "Opstaan", "uit bed komen"');
    expect(system).toContain('daily.wake-up = "Wake up" | nl-BE: "Wakker worden", "ontwaken"');
    expect(system).toContain('hygiene.brush-teeth = "Brush teeth"\n');
  });

  it('renders the same stage 1 system prompt for any parent text', async () => {
    const { parser, self } = setup();
    self.script(
      { content: stage1() },
      { content: stage2() },
      { content: stage1() },
      { content: stage2() },
    );
    await parser.parse(ctx, { text: TEXT });
    await parser.parse(ctx, { text: 'Avond: pyjama aan, ontwaken, SENTINEL-TEXT' });
    const first = self.calls[0]?.messages[0];
    const second = self.calls[2]?.messages[0];
    expect(first?.role).toBe('system');
    expect(second?.content).toBe(first?.content);
    expect(second?.content).not.toContain('SENTINEL');
  });

  it('sends no other locale words for a request in another locale', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    await parser.parse({ ...ctx, locale: 'fr-BE' }, { text: TEXT });
    const system = self.calls[0]?.messages[0]?.content ?? '';
    expect(system).toContain('daily.get-up = "Get up"\n');
    expect(system).not.toContain('Opstaan');
  });

  it('maps a step to the concept whose local label is exactly the parent words', async () => {
    const { parser, self } = setup();
    self.script({ content: wokeUp('Opstaan,') }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.steps[0]).toMatchObject({
      conceptHint: 'daily.get-up',
      intent: 'get up',
      hintSource: 'locale-term',
    });
    expect(parsed.steps[1]).toMatchObject({ hintSource: 'model' });
    // Stage 2 labels the corrected intent, not the model's "wake up".
    expect(JSON.parse(lastMessage(self, 1)).steps).toEqual([
      { intent: 'get up' },
      { intent: 'brush teeth' },
    ]);
  });

  it('fills a null hint from an exact local synonym', async () => {
    const { parser, self } = setup();
    self.script({ content: wokeUp('uit bed komen', null) }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: 'Eerst uit bed komen, dan tanden poetsen' });
    expect(parsed.steps[0]).toMatchObject({
      conceptHint: 'daily.get-up',
      hintSource: 'locale-term',
    });
  });

  it('keeps the model concept when the words are not in the parent text', async () => {
    const { parser, self } = setup();
    self.script({ content: wokeUp('uit bed komen') }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'daily.wake-up', hintSource: 'model' });
  });

  it('keeps the model concept when the words only contain a local term', async () => {
    const { parser, self } = setup();
    self.script({ content: wokeUp('Lukas: opstaan') }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'daily.wake-up', intent: 'wake up' });
  });

  it('keeps the model concept when the words are only part of a longer word in the text', async () => {
    const { parser, self } = setup();
    self.script({ content: wokeUp('opstaan') }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: 'Ochtend: vroegopstaan, tanden poetsen' });
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'daily.wake-up', hintSource: 'model' });
  });

  it('keeps the model concepts when the sources are swapped against the text order', async () => {
    // A shifted source: the model's concepts are right, its sources point at the other step.
    // The sources run against the text order and each text holds the model concept's word.
    const { parser, self } = setup();
    const shifted = stage1({
      steps: [
        step('wake up', 'daily.wake-up', 'opstaan'),
        step('get up', 'daily.get-up', 'ontwaken'),
      ],
    });
    self.script({ content: shifted }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: 'Ontwaken, opstaan' });
    expect(parsed.steps.map((s) => [s.conceptHint, s.hintSource])).toEqual([
      ['daily.wake-up', 'model'],
      ['daily.get-up', 'model'],
    ]);
  });

  it('keeps the model concept when its local term overlaps the words without holding them', async () => {
    const overlap = vocabularyFromConceptList({
      version: '1.0.0',
      concepts: [
        {
          id: 'hygiene.brush-teeth',
          labels: { en: { label: 'Brush teeth' }, 'nl-BE': { label: 'Tanden poetsen' } },
        },
        {
          id: 'hygiene.rinse',
          labels: { en: { label: 'Rinse' }, 'nl-BE': { label: 'Poetsen en spoelen' } },
        },
      ],
    });
    const { parser, self } = setup({ vocabulary: overlap });
    self.script(
      { content: stage1({ steps: [step('brush', 'hygiene.brush-teeth', 'poetsen en spoelen')] }) },
      { content: stage2(['Tanden poetsen']) },
    );
    const parsed = await parser.parse(ctx, { text: 'Tanden poetsen en spoelen' });
    expect(parsed.steps[0]).toMatchObject({
      conceptHint: 'hygiene.brush-teeth',
      hintSource: 'model',
    });
  });

  it('keeps the model concept when the words are a term two concepts share', async () => {
    const shared = vocabularyFromConceptList({
      version: '1.0.0',
      concepts: [
        { id: 'hygiene.wash', labels: { en: { label: 'Wash' }, 'nl-BE': { label: 'Wassen' } } },
        {
          id: 'hygiene.shower',
          labels: { en: { label: 'Shower' }, 'nl-BE': { label: 'Douchen', synonyms: ['wassen'] } },
        },
        { id: 'meal.drink', labels: { en: { label: 'Drink' } } },
      ],
    });
    const { parser, self } = setup({ vocabulary: shared });
    self.script(
      { content: stage1({ steps: [step('drink', 'meal.drink', 'wassen')] }) },
      { content: stage2(['Wassen']) },
    );
    const parsed = await parser.parse(ctx, { text: 'Wassen' });
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'meal.drink', hintSource: 'model' });
  });

  it('matches the Dutch IJ ligature as the letters ij', async () => {
    const ligature = vocabularyFromConceptList({
      version: '1.0.0',
      concepts: [
        { id: 'play.ice', labels: { en: { label: 'Ice' }, 'nl-BE': { label: 'IJsje eten' } } },
        { id: 'meal.eat', labels: { en: { label: 'Eat' } } },
      ],
    });
    const { parser, self } = setup({ vocabulary: ligature });
    self.script(
      { content: stage1({ steps: [step('eat', 'meal.eat', '\u{133}sje eten')] }) },
      { content: stage2(['IJsje eten']) },
    );
    const parsed = await parser.parse(ctx, { text: '\u{132}sje eten' });
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'play.ice', hintSource: 'locale-term' });
  });

  it('matches parent words written in NFD and with other case', async () => {
    const accented = vocabularyFromConceptList({
      version: '1.0.0',
      concepts: [
        { id: 'meal.cafe', labels: { en: { label: 'Cafe' }, 'nl-BE': { label: 'Café' } } },
        { id: 'meal.drink', labels: { en: { label: 'Drink' } } },
      ],
    });
    const { parser, self } = setup({ vocabulary: accented });
    self.script(
      { content: stage1({ steps: [step('drink', 'meal.drink', 'CAFÉ')] }) },
      { content: stage2(['Café']) },
    );
    const parsed = await parser.parse(ctx, { text: 'Naar het café' });
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'meal.cafe', hintSource: 'locale-term' });
  });

  it('keeps the model concept when a letter outside the BMP follows the words', async () => {
    const { parser, self } = setup();
    self.script({ content: wokeUp('opstaan') }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: 'opstaan\u{1D400}, tanden poetsen' });
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'daily.wake-up', hintSource: 'model' });
  });

  it('does not fail for a locale tag that names an object property', async () => {
    const { parser, self } = setup({ selfModels: { constructor: 'dev-model:7b' } });
    self.script({ content: stage1() }, { content: stage2() });
    await expect(
      parser.parse({ ...ctx, locale: 'constructor' }, { text: TEXT }),
    ).resolves.toMatchObject({ title: 'Ochtend' });
  });

  it('applies the same mapping to an answer served from the cache', async () => {
    const { parser, self } = setup();
    self.script({ content: wokeUp('opstaan') }, { content: stage2() });
    await parser.parse(ctx, { text: TEXT });
    const again = await parser.parse(ctx, { text: TEXT });
    expect(self.calls).toHaveLength(2);
    expect(again.stages.parseSteps.attempts).toBe(0);
    expect(again.steps[0]).toMatchObject({
      conceptHint: 'daily.get-up',
      hintSource: 'locale-term',
    });
  });

  it('misses the cache when a local synonym in the vocabulary changes', async () => {
    const cache = createInMemoryParseCache();
    const a = setup({ cache });
    a.self.script({ content: stage1() }, { content: stage2() });
    await a.parser.parse(ctx, { text: TEXT });
    const changed = vocabularyFromConceptList({
      version: '1.0.0',
      concepts: vocabulary.concepts.map((c) => ({
        id: c.id,
        labels: c.id === 'daily.get-up' ? { ...c.terms, 'nl-BE': { label: 'Opstaan' } } : c.terms,
      })),
    });
    const b = setup({ cache, vocabulary: changed });
    b.self.script({ content: stage1() });
    await b.parser.parse(ctx, { text: TEXT });
    // Stage 1 misses; stage 2 has the same input and prompt, so it hits.
    expect(b.self.calls).toHaveLength(1);
  });

  it('keeps parse-steps 1.0.0 loadable: English concept lines only, no source needed', async () => {
    const v1 = { ...prompts, parseSteps: await loadPrompt('parse-steps', '1.0.0') };
    const { parser, self } = setup({ prompts: v1 });
    const old = stage1({
      steps: [{ intent: 'wake up', conceptHint: 'daily.wake-up', time: null, notes: null }],
    });
    self.script({ content: old }, { content: stage2(['Wakker worden']) });
    const parsed = await parser.parse(ctx, { text: TEXT });
    const system = self.calls[0]?.messages[0]?.content ?? '';
    expect(system).toContain('daily.get-up = Get up\n');
    expect(system).not.toContain('Opstaan');
    expect(parsed.steps[0]).toMatchObject({ conceptHint: 'daily.wake-up', hintSource: 'model' });
    expect(parsed.provenance.promptId).toBe('parse-steps@1.0.0');
  });
});

describe('local term check on the MVP vocabulary (S12-1, review of PR #60)', () => {
  // The real concept list has many nested terms ("drinken" inside "water drinken"). A term of
  // the model's concept inside the step's own words must not keep a wrong answer.
  const mvp = mvpVocabulary;

  const checked = async (text: string, steps: ReturnType<typeof step>[]) => {
    const { parser, self } = setup({ vocabulary: mvp });
    self.script(
      { content: stage1({ steps }) },
      { content: stage2(steps.map((_, i) => `Stap ${i + 1}`)) },
    );
    const parsed = await parser.parse(ctx, { text });
    return parsed.steps.map((s) => [s.conceptHint, s.hintSource]);
  };

  it.each([
    ['meal.drink', 'water drinken', 'Water drinken', 'meal.drink-water'],
    ['school.school-day', 'fiets naar school', 'Fiets naar school', 'travel.cycle-to-school'],
    ['play.free-play', 'buiten spelen', 'Buiten spelen', 'play.play-outside'],
    ['meal.eat', 'fruit eten', 'Fruit eten', 'meal.fruit'],
  ])('maps %s to the longer concept for the exact words "%s"', async (hint, source, text, want) => {
    expect(await checked(text, [step('x', hint, source)])).toEqual([[want, 'locale-term']]);
  });

  it("maps a step to its own words when the model's concept is another step's words", async () => {
    const result = await checked('wakker worden, opstaan', [
      step('wake up', 'daily.wake-up', 'wakker worden'),
      step('wake up', 'daily.wake-up', 'opstaan'),
    ]);
    expect(result).toEqual([
      ['daily.wake-up', 'model'],
      ['daily.get-up', 'locale-term'],
    ]);
  });

  it("keeps the model concept when a shortened source sits inside the model concept's term", async () => {
    const result = await checked('Water drinken', [
      step('drink water', 'meal.drink-water', 'drinken'),
    ]);
    expect(result).toEqual([['meal.drink-water', 'model']]);
  });

  it('keeps the model concepts when two sources are swapped', async () => {
    const result = await checked('Ontwaken, opstaan', [
      step('wake up', 'daily.wake-up', 'opstaan'),
      step('get up', 'daily.get-up', 'ontwaken'),
    ]);
    expect(result).toEqual([
      ['daily.wake-up', 'model'],
      ['daily.get-up', 'model'],
    ]);
  });

  it('reads a repeated source as in order', async () => {
    const result = await checked('Tanden poetsen, wakker worden, opstaan, tanden poetsen', [
      step('brush teeth', 'hygiene.brush-teeth', 'tanden poetsen'),
      step('wake up', 'daily.wake-up', 'wakker worden'),
      step('wake up', 'daily.wake-up', 'opstaan'),
      step('brush teeth', 'hygiene.brush-teeth', 'tanden poetsen'),
    ]);
    expect(result[2]).toEqual(['daily.get-up', 'locale-term']);
  });

  it('places the other sources in order around a source that is not in the text', async () => {
    const result = await checked('wakker worden, tanden poetsen, opstaan', [
      step('wake up', 'daily.wake-up', 'wakker worden'),
      step('brush teeth', 'hygiene.brush-teeth', 'tanden schrobben'),
      step('wake up', 'daily.wake-up', 'opstaan'),
    ]);
    expect(result).toEqual([
      ['daily.wake-up', 'model'],
      ['hygiene.brush-teeth', 'model'],
      ['daily.get-up', 'locale-term'],
    ]);
  });

  it("maps the words when a heading holds the model concept's term", async () => {
    const result = await checked('School: opstaan, fiets naar school', [
      step('get up', 'daily.get-up', 'opstaan'),
      step('go to school', 'school.school-day', 'fiets naar school'),
    ]);
    expect(result[1]).toEqual(['travel.cycle-to-school', 'locale-term']);
  });

  /** Pairs of nl-BE terms of two concepts where the shorter is a whole phrase in the longer. */
  const nestedPairs = () => {
    const terms = mvp.concepts.flatMap((c) => {
      const local = termsFor(c, 'nl-BE');
      return local ? [local.label, ...local.synonyms].map((t) => ({ id: c.id, term: t })) : [];
    });
    const norm = (t: string) => normaliseTerm(t, 'nl-BE');
    return terms.flatMap((short) =>
      terms
        .filter(
          (long) =>
            long.id !== short.id &&
            norm(long.term) !== norm(short.term) &&
            ` ${norm(long.term)} `.includes(` ${norm(short.term)} `),
        )
        .map((long) => ({ short, long })),
    );
  };
  // Computed at collection time, so each pair is its own test case with its own timeout: one
  // case builds two parsers (two schema compiles each), which a slow CI runner must fit in.
  const pairs = nestedPairs();

  it('finds at least 40 nested MVP pairs to sweep', () => {
    expect(pairs.length).toBeGreaterThanOrEqual(40);
  });

  it.each(pairs)(
    'maps the exact longer term and keeps a shortened source for $short.id "$short.term" in $long.id "$long.term"',
    async ({ short, long }) => {
      const wrong: string[] = [];
      const exact = await checked(long.term, [step('x', short.id, long.term)]);
      if (exact[0]?.[0] !== long.id) wrong.push(`exact ${short.id} -> ${long.id}`);
      const shortened = await checked(long.term, [step('x', long.id, short.term)]);
      if (shortened[0]?.[0] !== long.id) wrong.push(`shortened ${long.id} -> ${short.id}`);
      expect(wrong).toEqual([]);
    },
  );
});

describe('shift guard on the MVP vocabulary (S12b-2)', () => {
  // A model with right concepts but sources moved one step along (still in text order) must
  // not get its right steps overwritten, while a concept swap with right sources is still
  // fixed. Sweeps call the post-check directly: no parser, no schema compile per case.
  const mvp = mvpVocabulary;
  const index = conceptTermIndex(mvp, 'nl-BE');
  const idOf = (term: string): string => {
    const id = index.get(normaliseTerm(term, 'nl-BE'));
    if (!id) throw new Error(`no single MVP concept for ${term}`);
    return id;
  };
  const englishOf = new Map(mvp.concepts.map((c) => [c.id, c.label.toLocaleLowerCase('en')]));
  const modelStep = (id: string, source: string) => step(englishOf.get(id) ?? id, id, source);
  const concepts = (text: string, steps: ReturnType<typeof step>[]) =>
    checkLocaleTerms(steps, text, 'nl-BE', mvp).map((s) => s.conceptHint);

  const routines: { name: string; heading: string; terms: string[] }[] = [
    {
      name: 'Lukas morning',
      heading: 'Ochtend voor Lukas: ',
      terms: [
        'opstaan',
        'plassen',
        'aankleden',
        'ontbijt',
        'tanden poetsen',
        'jas aan',
        'fiets naar school',
      ],
    },
    { name: 'wake and get up', heading: '', terms: ['ontwaken', 'opstaan', 'plassen'] },
    {
      name: 'evening',
      heading: 'Avond: ',
      terms: [
        'avondeten',
        'douchen',
        'pyjama aan',
        'tanden poetsen',
        'voorlezen',
        'licht uit',
        'slapen',
      ],
    },
    {
      name: 'after school',
      heading: 'Na school: ',
      terms: [
        'naar huis',
        'vieruurtje',
        'huiswerk maken',
        'buiten spelen',
        'tafel dekken',
        'avondeten',
      ],
    },
    {
      name: 'saturday',
      heading: 'Zaterdag: ',
      terms: [
        'wakker worden',
        'opstaan',
        'ontbijt',
        'zwemles',
        'boterham eten',
        'speeltuin',
        'bad nemen',
      ],
    },
  ];
  const textOf = (r: (typeof routines)[number]) => `${r.heading}${r.terms.join(', ')}`;
  const NOT_IN_TEXT = 'iets anders';

  /**
   * Right concepts; each source is the words of the step `by` places along. Steps shifted past
   * the end repeat the end term of the text (the last one forward, the first one backward), so
   * the sources stay in text order and the order veto cannot catch the shift, or name words
   * that are not in the text.
   */
  const shifted = (terms: string[], by: number, end: 'repeat' | 'absent') =>
    terms.map((term, i) => {
      const other = terms[i + by];
      const endTerm = by > 0 ? terms.at(-1) : terms[0];
      const source = other ?? (end === 'repeat' ? (endTerm ?? term) : NOT_IN_TEXT);
      return modelStep(idOf(term), source);
    });

  it('keeps the right concepts for "ontwaken, opstaan, plassen" with sources shifted forward', async () => {
    const { parser, self } = setup({ vocabulary: mvp });
    const steps = [
      modelStep('daily.wake-up', 'opstaan'),
      modelStep('daily.get-up', 'plassen'),
      modelStep('hygiene.toilet', 'plassen'),
    ];
    self.script({ content: stage1({ steps }) }, { content: stage2(['a', 'b', 'c']) });
    const parsed = await parser.parse(ctx, { text: 'ontwaken, opstaan, plassen' });
    // The step the guard kept is marked, so evals can count it, and keeps the model's intent,
    // so stage 2 labels the model's concept. Step 2's "plassen" is out of order (two steps on
    // one "plassen"), so the order veto keeps it as a plain model answer.
    expect(parsed.steps.map((s) => [s.conceptHint, s.hintSource, s.intent])).toEqual([
      ['daily.wake-up', 'shift-guard', englishOf.get('daily.wake-up')],
      ['daily.get-up', 'model', englishOf.get('daily.get-up')],
      ['hygiene.toilet', 'model', englishOf.get('hygiene.toilet')],
    ]);
  });

  it('still fixes two close concepts swapped with the sources right', async () => {
    const { parser, self } = setup({ vocabulary: mvp });
    const steps = [
      modelStep('daily.get-up', 'wakker worden'),
      modelStep('daily.wake-up', 'opstaan'),
    ];
    self.script({ content: stage1({ steps }) }, { content: stage2(['a', 'b']) });
    const parsed = await parser.parse(ctx, { text: 'wakker worden, opstaan' });
    expect(parsed.steps.map((s) => [s.conceptHint, s.hintSource])).toEqual([
      ['daily.wake-up', 'locale-term'],
      ['daily.get-up', 'locale-term'],
    ]);
  });

  it('still fills steps the model gave no concept, even on one shared source', () => {
    // The guard protects concepts the model gave; a null hint has none to protect.
    const steps = [
      modelStep('daily.wake-up', 'ontwaken'),
      step('get up', null, 'opstaan'),
      step('get up', null, 'opstaan'),
    ];
    expect(
      checkLocaleTerms(steps, 'ontwaken, opstaan, plassen', 'nl-BE', mvp).map((s) => [
        s.conceptHint,
        s.hintSource,
      ]),
    ).toEqual([
      ['daily.wake-up', 'model'],
      ['daily.get-up', 'locale-term'],
      ['daily.get-up', 'locale-term'],
    ]);
  });

  it('still fixes a repeated step when the text holds its words twice', () => {
    const text = 'opstaan, tanden poetsen, opstaan';
    expect(
      concepts(text, [
        modelStep('daily.get-up', 'opstaan'),
        modelStep('hygiene.brush-teeth', 'tanden poetsen'),
        modelStep('daily.wake-up', 'opstaan'),
      ]),
    ).toEqual(['daily.get-up', 'hygiene.brush-teeth', 'daily.get-up']);
  });

  const marks = (text: string, steps: ReturnType<typeof step>[]) =>
    checkLocaleTerms(steps, text, 'nl-BE', mvp).map((s) => [s.conceptHint, s.hintSource]);
  const lukas = textOf(routines[0] ?? { name: '', heading: '', terms: [] });
  const lukasTerms = routines[0]?.terms ?? [];

  it('rolls back a shift that runs through a step the model gave no concept', () => {
    expect(
      marks('ontwaken, opstaan, plassen', [
        modelStep('daily.wake-up', 'opstaan'),
        step('get up', null, 'plassen'),
        modelStep('hygiene.toilet', 'plassen'),
      ]),
    ).toEqual([
      ['daily.wake-up', 'shift-guard'],
      [null, 'shift-guard'],
      ['hygiene.toilet', 'model'],
    ]);
  });

  it('rolls back a longer shift through a null step in the Lukas sentence', () => {
    // Sources shifted forward by one; the model gave no concept for "ontbijt".
    const steps = lukasTerms.map((term, i) =>
      i === 3
        ? step('eat breakfast', null, lukasTerms[i + 1] ?? term)
        : modelStep(idOf(term), lukasTerms[i + 1] ?? term),
    );
    expect(concepts(lukas, steps)).toEqual(lukasTerms.map((t, i) => (i === 3 ? null : idOf(t))));
  });

  it('rolls back a shift through two null steps in the Lukas sentence', () => {
    const nulls = new Set([0, 2]);
    const steps = lukasTerms.map((term, i) => {
      const source = lukasTerms[i + 1] ?? term;
      return nulls.has(i) ? step('x', null, source) : modelStep(idOf(term), source);
    });
    const result = concepts(lukas, steps);
    expect(result.filter((_, i) => !nulls.has(i))).toEqual(
      lukasTerms.filter((_, i) => !nulls.has(i)).map(idOf),
    );
  });

  it('rolls back a shift through two null steps between two synonyms of a concept', () => {
    const result = concepts('wakker worden, opstaan, plassen, uit bed komen', [
      modelStep('daily.wake-up', 'opstaan'),
      step('x', null, 'plassen'),
      step('x', null, 'uit bed komen'),
      modelStep('daily.get-up', 'uit bed komen'),
    ]);
    expect([result[0], result[3]]).toEqual(['daily.wake-up', 'daily.get-up']);
  });

  it('keeps a good override when a step the model gave no concept shares its source', () => {
    const steps = lukasTerms.map((term) => modelStep(idOf(term), term));
    steps.splice(0, 1, modelStep('daily.wake-up', 'opstaan'), step('get up', null, 'opstaan'));
    expect(marks(lukas, steps).slice(0, 2)).toEqual([
      ['daily.get-up', 'locale-term'],
      [null, 'shift-guard'],
    ]);
  });

  it('keeps the fill of a null step at the end of a shift chain', () => {
    expect(
      marks('ontwaken, opstaan, plassen', [
        modelStep('daily.wake-up', 'opstaan'),
        modelStep('daily.get-up', 'plassen'),
        step('use the toilet', null, 'plassen'),
      ]),
    ).toEqual([
      ['daily.wake-up', 'shift-guard'],
      ['daily.get-up', 'model'],
      ['hygiene.toilet', 'locale-term'],
    ]);
  });

  // "opstaan" and "uit bed komen" are both daily.get-up terms.
  const twoSynonyms = 'ontbijt, opstaan, plassen, uit bed komen';

  it('does not count a synonym no step stands on as a place for a shifted step', () => {
    expect(
      concepts(twoSynonyms, [
        modelStep('meal.breakfast', 'opstaan'),
        modelStep('daily.get-up', 'plassen'),
        modelStep('hygiene.toilet', 'plassen'),
      ]),
    ).toEqual(['meal.breakfast', 'daily.get-up', 'hygiene.toilet']);
  });

  it('rolls back a backward shift whose concept has two synonyms in the text', () => {
    expect(
      concepts(twoSynonyms, [
        modelStep('meal.breakfast', 'ontbijt'),
        modelStep('daily.get-up', 'ontbijt'),
        modelStep('hygiene.toilet', 'opstaan'),
        modelStep('daily.get-up', 'plassen'),
      ]),
    ).toEqual(['meal.breakfast', 'daily.get-up', 'hygiene.toilet', 'daily.get-up']);
  });

  it('still fixes a step on the second synonym of a concept', () => {
    expect(
      concepts(twoSynonyms, [
        modelStep('meal.breakfast', 'ontbijt'),
        modelStep('daily.get-up', 'opstaan'),
        modelStep('hygiene.toilet', 'plassen'),
        modelStep('daily.wake-up', 'uit bed komen'),
      ]),
    ).toEqual(['meal.breakfast', 'daily.get-up', 'hygiene.toilet', 'daily.get-up']);
  });

  const shiftCases = routines.flatMap((r) =>
    // One step either way (S12b-2), and two steps as a margin. Every case fails without the
    // guard; a two-step shift with the end term repeated in a three-step routine is left out,
    // because its one shifted step is out of order and the order veto alone keeps it.
    [1, -1, 2, -2].flatMap((by) =>
      (['repeat', 'absent'] as const)
        .filter((end) => end === 'absent' || Math.abs(by) < r.terms.length - 1)
        .map((end) => ({ ...r, by, end })),
    ),
  );

  it.each(shiftCases)(
    'overwrites no right concept in $name with sources shifted by $by (end: $end)',
    ({ by, end, ...r }) => {
      const result = checkLocaleTerms(shifted(r.terms, by, end), textOf(r), 'nl-BE', mvp);
      const ids = r.terms.map(idOf);
      expect(result.map((s) => [s.conceptHint, s.intent])).toEqual(
        ids.map((id) => [id, englishOf.get(id)]),
      );
      // No step keeps an override, and the guard (not the order veto alone) kept the answer.
      expect(result.map((s) => s.hintSource).filter((h) => h === 'locale-term')).toEqual([]);
      expect(result.some((s) => s.hintSource === 'shift-guard')).toBe(true);
    },
  );

  // A shift through steps the model gave no concept (review of PR #61): every pair of null
  // steps in each routine, sources shifted by one step either way, the end term repeated. The
  // three-step routine is left out: with two null steps some of its cases leave one model
  // step and pass without the guard.
  const nullShiftCases = routines
    .filter((r) => r.terms.length > 3)
    .flatMap((r) =>
      ([1, -1] as const).flatMap((by) =>
        r.terms.flatMap((_, a) =>
          r.terms.slice(a + 1).map((__, k) => ({ ...r, by, nulls: `${a},${a + k + 1}` })),
        ),
      ),
    );

  it.each(nullShiftCases)(
    'overwrites no right concept in $name with sources shifted by $by and null steps $nulls',
    ({ by, nulls, ...r }) => {
      const at = new Set(nulls.split(',').map(Number));
      const steps = shifted(r.terms, by, 'repeat').map((s, i) =>
        at.has(i) ? { ...s, conceptHint: null } : s,
      );
      const result = concepts(textOf(r), steps);
      const want = r.terms.map(idOf);
      expect(result.filter((_, i) => !at.has(i))).toEqual(want.filter((_, i) => !at.has(i)));
    },
  );

  const swapCases = routines.flatMap((r) => r.terms.slice(1).map((_, k) => ({ ...r, at: k })));

  it.each(swapCases)(
    'fixes the concepts of steps $at and the next swapped in $name with the sources right',
    ({ at, ...r }) => {
      const ids = r.terms.map(idOf);
      const model = [...ids];
      [model[at], model[at + 1]] = [ids[at + 1] ?? '', ids[at] ?? ''];
      const steps = r.terms.map((term, i) => modelStep(model[i] ?? '', term));
      expect(concepts(textOf(r), steps)).toEqual(ids);
    },
  );

  const conceptShiftCases = routines.flatMap((r) => ([1, -1] as const).map((by) => ({ ...r, by })));

  it.each(conceptShiftCases)(
    'fixes every concept in $name when the concepts are shifted by $by with the sources right',
    ({ by, ...r }) => {
      const ids = r.terms.map(idOf);
      const steps = r.terms.map((term, i) => modelStep(ids[i + by] ?? ids[i] ?? '', term));
      expect(concepts(textOf(r), steps)).toEqual(ids);
    },
  );
});

describe('schema enforcement with one retry (LLM-04)', () => {
  it('accepts valid output the first time with one call per stage', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.stages.parseSteps.attempts).toBe(1);
    expect(parsed.stages.localiseLabels.attempts).toBe(1);
  });

  it('retries once with the validation error and accepts valid output on the retry', async () => {
    const { parser, self } = setup();
    self.script(
      { content: stage1({ partOfDay: 'teatime' }) },
      { content: stage1() },
      { content: stage2() },
    );
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(self.calls).toHaveLength(3);
    expect(parsed.stages.parseSteps.attempts).toBe(2);
    expect(lastMessage(self, 1)).toContain('/partOfDay');
    expect(lastMessage(self, 1)).not.toContain('teatime');
  });

  it('throws LLM_OUTPUT_INVALID after a second invalid answer and skips stage 2', async () => {
    const { parser, self } = setup();
    self.script({ content: 'not json' }, { content: stage1({ steps: [] }) });
    const error = await parser.parse(ctx, { text: TEXT }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmOutputInvalidError);
    expect(error).toMatchObject({ code: 'LLM_OUTPUT_INVALID', leftEu: false });
    expect(self.calls).toHaveLength(2);
  });

  it('treats a concept outside the closed vocabulary as invalid (LLM-09)', async () => {
    const { parser, self } = setup();
    const invented = stage1({
      steps: [step('fly', 'magic.fly-to-moon', 'vliegen')],
    });
    self.script({ content: invented }, { content: invented });
    await expect(parser.parse(ctx, { text: TEXT })).rejects.toBeInstanceOf(LlmOutputInvalidError);
    expect(lastMessage(self, 1)).toContain('/steps/0/conceptHint');
  });

  it('rejects a non-null stage 1 note, so model free text never reaches the cache (DM-04)', async () => {
    const { parser, self, cache } = setup();
    const noted = stage1({
      steps: [{ ...step('get up', 'daily.get-up', 'opstaan'), notes: 'SENTINEL-NOTE' }],
    });
    self.script({ content: noted }, { content: noted });
    const error = await parser.parse(ctx, { text: TEXT }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmOutputInvalidError);
    expect(lastMessage(self, 1)).toContain('/steps/0/notes');
    expect(lastMessage(self, 1)).not.toContain('SENTINEL');
    expect(cache.size()).toBe(0);
  });

  it('retries stage 2 when the number of labels differs from the number of steps', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2(['Opstaan']) }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.stages.localiseLabels.attempts).toBe(2);
    expect(lastMessage(self, 2)).toContain('/labels');
  });

  it('throws LLM_OUTPUT_INVALID when stage 2 fails twice', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2(['']) }, { content: stage2(['', '']) });
    await expect(parser.parse(ctx, { text: TEXT })).rejects.toMatchObject({
      code: 'LLM_OUTPUT_INVALID',
    });
  });
});

describe('determinism (LLM-07)', () => {
  it('sends temperature 0 and the configured seed on every call, retries included', async () => {
    const { parser, self } = setup();
    self.script({ content: 'x' }, { content: stage1() }, { content: stage2() });
    await parser.parse(ctx, { text: TEXT });
    expect(self.calls.map((c) => [c.temperature, c.seed])).toEqual([
      [0, 42],
      [0, 42],
      [0, 42],
    ]);
  });

  it('sends no seed to an adapter that does not support one', async () => {
    const { parser, self } = setup({
      capabilities: { structuredOutput: 'json-schema', seed: false },
    });
    self.script({ content: stage1() }, { content: stage2() });
    await parser.parse(ctx, { text: TEXT });
    expect(self.calls.every((c) => c.temperature === 0 && c.seed === undefined)).toBe(true);
  });
});

describe('cache (LLM-07)', () => {
  it('answers an identical request from the cache without a provider call', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    const first = await parser.parse(ctx, { text: TEXT });
    const second = await parser.parse(ctx, { text: TEXT.normalize('NFD') });
    expect(self.calls).toHaveLength(2);
    expect(second.steps).toEqual(first.steps);
    expect(second.provenance).toEqual(first.provenance);
    expect(second.stages.parseSteps.attempts).toBe(0);
  });

  it('misses when the input changes', async () => {
    const { parser, self } = setup();
    self.script(
      { content: stage1() },
      { content: stage2() },
      { content: stage1() },
      { content: stage2() },
    );
    await parser.parse(ctx, { text: TEXT });
    await parser.parse(ctx, { text: `${TEXT}, ontbijt` });
    expect(self.calls).toHaveLength(4);
  });

  it('misses when the locale changes', async () => {
    const { parser, self } = setup();
    self.script(
      { content: stage1() },
      { content: stage2() },
      { content: stage1() },
      { content: stage2() },
    );
    await parser.parse(ctx, { text: TEXT });
    await parser.parse({ ...ctx, locale: 'fr-BE' }, { text: TEXT });
    expect(self.calls).toHaveLength(4);
  });

  it('misses when the model changes', async () => {
    const cache = createInMemoryParseCache();
    const a = setup({ cache });
    a.self.script({ content: stage1() }, { content: stage2() });
    await a.parser.parse(ctx, { text: TEXT });
    const b = setup({ cache, selfModel: 'dev-model:8b' });
    b.self.script({ content: stage1() }, { content: stage2() });
    await b.parser.parse(ctx, { text: TEXT });
    expect(b.self.calls).toHaveLength(2);
    expect(cache.size()).toBe(4);
  });

  it('misses when the thinking setting changes (QA1-3)', async () => {
    const cache = createInMemoryParseCache();
    const a = setup({ cache });
    a.self.script({ content: stage1() }, { content: stage2() });
    await a.parser.parse(ctx, { text: TEXT });
    const b = setup({ cache, selfThinking: false });
    b.self.script({ content: stage1() }, { content: stage2() });
    await b.parser.parse(ctx, { text: TEXT });
    expect(b.self.calls).toHaveLength(2);
    expect(cache.size()).toBe(4);
  });

  it('misses when the prompt version changes', async () => {
    const cache = createInMemoryParseCache();
    const a = setup({ cache });
    a.self.script({ content: stage1() }, { content: stage2() });
    await a.parser.parse(ctx, { text: TEXT });
    const bumped = { ...prompts.parseSteps, version: '1.0.1', ref: 'parse-steps@1.0.1' };
    const b = setup({ cache, prompts: { ...prompts, parseSteps: bumped } });
    b.self.script({ content: stage1() });
    const parsed = await b.parser.parse(ctx, { text: TEXT });
    // Stage 1 misses; stage 2 has the same input and prompt, so it hits.
    expect(b.self.calls).toHaveLength(1);
    expect(parsed.provenance.promptId).toBe('parse-steps@1.0.1');
  });

  it('misses when the configured seed changes', async () => {
    const cache = createInMemoryParseCache();
    const a = setup({ cache });
    a.self.script({ content: stage1() }, { content: stage2() });
    await a.parser.parse(ctx, { text: TEXT });
    const b = setup({ cache, seed: 7 });
    b.self.script({ content: stage1() }, { content: stage2() });
    await b.parser.parse(ctx, { text: TEXT });
    expect(b.self.calls.map((c) => c.seed)).toEqual([7, 7]);
    expect(cache.size()).toBe(4);
  });

  it('caches only the first target, so an EU fallback answer never shadows self-hosted', async () => {
    const { parser, self, mistral, cache } = setup({ mistral: true, mistralRegion: 'eu' });
    self.script(new LlmProviderError('self-hosted', 'timeout'), { content: stage2() });
    mistral.script({ content: stage1() });
    const first = await parser.parse(ctx, { text: TEXT });
    expect(first.provenance).toMatchObject({ modelProvider: 'mistral', leftEu: false });
    // Only the self-hosted stage 2 answer was stored.
    expect(cache.size()).toBe(1);
    self.script({ content: stage1() });
    const again = await parser.parse(ctx, { text: TEXT });
    expect(again.provenance).toMatchObject({ modelProvider: 'self-hosted', leftEu: false });
    expect(again.stages.localiseLabels.attempts).toBe(0);
    expect(mistral.calls).toHaveLength(1);
  });

  it('never serves a cached entry marked leftEu, even if a cache returns one', async () => {
    const inner = createInMemoryParseCache();
    const leaky: ParseCache = {
      ...inner,
      get: () => ({
        value: JSON.parse(stage1()),
        provider: 'mistral',
        modelId: 'hosted-model',
        leftEu: true,
      }),
    };
    const { parser, self } = setup({ cache: leaky });
    self.script({ content: stage1() }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(self.calls).toHaveLength(2);
    expect(parsed.provenance).toMatchObject({ modelProvider: 'self-hosted', leftEu: false });
  });

  it('misses for another account, so accounts never share entries', async () => {
    const { parser, self } = setup();
    self.script(
      { content: stage1() },
      { content: stage2() },
      { content: stage1() },
      { content: stage2() },
    );
    await parser.parse(ctx, { text: TEXT });
    await parser.parse({ ...ctx, userId: 'acct-2' }, { text: TEXT });
    expect(self.calls).toHaveLength(4);
  });

  it('caches nothing when the output stays invalid', async () => {
    const { parser, self, cache } = setup();
    self.script({ content: 'x' }, { content: 'y' });
    await expect(parser.parse(ctx, { text: TEXT })).rejects.toBeInstanceOf(LlmOutputInvalidError);
    expect(cache.size()).toBe(0);
  });

  it('keeps nothing for an account purged while its parse was running', async () => {
    const { parser, self, cache } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    const pending = parser.parse(ctx, { text: TEXT });
    cache.purgeAccount('acct-1');
    await pending;
    expect(cache.size()).toBe(0);
  });

  it('keeps nothing when the purge lands between the stage 1 and stage 2 writes', async () => {
    const cache = createInMemoryParseCache();
    const { parser, self } = setup({ cache });
    self.script({ content: stage1() }, { content: stage2() });
    const complete = self.complete.bind(self);
    let calls = 0;
    self.complete = async (request) => {
      calls += 1;
      if (calls === 2) cache.purgeAccount('acct-1');
      return complete(request);
    };
    await parser.parse(ctx, { text: TEXT });
    expect(cache.size()).toBe(0);
  });

  it('calls the model again after the account was purged', async () => {
    const { parser, self, cache } = setup();
    self.script(
      { content: stage1() },
      { content: stage2() },
      { content: stage1() },
      { content: stage2() },
    );
    await parser.parse(ctx, { text: TEXT });
    cache.purgeAccount('acct-1');
    await parser.parse(ctx, { text: TEXT });
    expect(self.calls).toHaveLength(4);
  });
});

describe('provenance (LLM-06, PRV-04)', () => {
  it('records the parse-steps prompt, the provider and the configured model ID', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1(), model: 'server-says-something-else' }, { content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.provenance).toEqual({
      promptId: 'parse-steps@1.1.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model:7b',
      leftEu: false,
    });
    expect(parsed.stages.localiseLabels.promptId).toBe('localise-labels@1.0.0');
  });

  it('sets leftEu when an opted-in non-EU fallback answered a stage', async () => {
    const { parser, self, mistral } = setup({ mistral: true, optIn: true });
    self.script({ content: stage1() }, new LlmProviderError('self-hosted', 'timeout'));
    mistral.script({ content: stage2() });
    const parsed = await parser.parse(ctx, { text: TEXT });
    expect(parsed.provenance).toMatchObject({ modelProvider: 'self-hosted', leftEu: true });
    expect(parsed.stages.localiseLabels).toMatchObject({ modelProvider: 'mistral', leftEu: true });
  });

  it('keeps the EU boundary without opt-in: the non-EU fallback is never called', async () => {
    const { parser, self, mistral } = setup({ mistral: true, optIn: false });
    self.script(new LlmProviderError('self-hosted', 'timeout'));
    await expect(parser.parse(ctx, { text: TEXT })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(mistral.calls).toHaveLength(0);
  });

  it('carries leftEu from stage 1 into a stage 2 failure', async () => {
    const { parser, self, mistral } = setup({ mistral: true, optIn: true });
    self.script(new LlmProviderError('self-hosted', 'timeout'), { content: 'x' }, { content: 'y' });
    mistral.script({ content: stage1() });
    const error = await parser.parse(ctx, { text: TEXT }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'LLM_OUTPUT_INVALID', leftEu: true });
  });

  it('carries leftEu from stage 1 when no provider may serve stage 2', async () => {
    const answers = [true, false];
    const { parser, mistral } = setup({
      mistral: true,
      selfModels: {},
      optInAnswer: () => answers.shift() ?? false,
    });
    mistral.script({ content: stage1() });
    const error = await parser.parse(ctx, { text: TEXT }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmNoEligibleProviderError);
    expect(error).toMatchObject({ code: 'LLM_NO_ELIGIBLE_PROVIDER', leftEu: true });
  });

  it('keeps stage 1 leftEu when stage 2 fails with an unknown error', async () => {
    // A foreign error that is none of the typed errors: here the cache fails in stage 2.
    const inner = createInMemoryParseCache();
    let gets = 0;
    const failing: ParseCache = {
      ...inner,
      get: (key) => {
        gets += 1;
        if (gets === 2) throw new TypeError('SENTINEL-BUG');
        return inner.get(key);
      },
    };
    const { parser, self, mistral } = setup({ mistral: true, optIn: true, cache: failing });
    self.script(new LlmProviderError('self-hosted', 'timeout'));
    mistral.script({ content: stage1() });
    const error = await parser.parse(ctx, { text: TEXT }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect(error).toMatchObject({ code: 'LLM_UNAVAILABLE', leftEu: true });
    expect(String((error as Error).message)).not.toContain('SENTINEL');
  });

  it('never serves a non-EU answer from the cache, so a revoked opt-in holds', async () => {
    let optIn = true;
    const { parser, self, mistral, cache } = setup({ mistral: true, optInAnswer: () => optIn });
    self.script(new LlmProviderError('self-hosted', 'timeout'), { content: stage2() });
    mistral.script({ content: stage1() });
    await parser.parse(ctx, { text: TEXT });
    // Only the EU stage 2 answer was cached.
    expect(cache.size()).toBe(1);
    optIn = false;
    self.script({ content: stage1() });
    const again = await parser.parse(ctx, { text: TEXT });
    expect(again.provenance).toMatchObject({ modelProvider: 'self-hosted', leftEu: false });
    expect(mistral.calls).toHaveLength(1);
  });
});

describe('prompt loading', () => {
  it('tries again after a failed prompt load instead of failing forever', async () => {
    let loads = 0;
    const loader = async () => {
      loads += 1;
      if (loads === 1) throw new Error('disk not ready');
      return prompts;
    };
    const { parser, self } = setup({ prompts: loader });
    await expect(parser.parse(ctx, { text: TEXT })).rejects.toThrow('disk not ready');
    self.script({ content: stage1() }, { content: stage2() });
    await expect(parser.parse(ctx, { text: TEXT })).resolves.toMatchObject({ title: 'Ochtend' });
    expect(loads).toBe(2);
  });
});

describe('no content in logs (CLAUDE.md section 9)', () => {
  it('logs no input, prompt text, label or account ID', async () => {
    const { parser, self, logs } = setup();
    self.script({ content: 'x' }, { content: stage1() }, { content: stage2() });
    await parser.parse(ctx, { text: TEXT });
    expect(logs.length).toBeGreaterThan(0);
    const text = JSON.stringify(logs);
    for (const s of ['Lukas', 'opstaan', 'Opstaan', 'Concept list', 'brush', 'acct-1']) {
      expect(text).not.toContain(s);
    }
  });

  it('puts no input or output text in the typed error', async () => {
    const { parser, self } = setup();
    self.script({ content: '{"steps":"SENTINEL-OUT"}' }, { content: '{"steps":"SENTINEL-OUT"}' });
    const error = await parser.parse(ctx, { text: `${TEXT} SENTINEL-IN` }).catch((e: unknown) => e);
    const text = JSON.stringify(error) + String((error as Error).message);
    expect(text).not.toContain('SENTINEL');
    expect(text).not.toContain('Lukas');
  });
});

describe('caller abort (S11-10, S-22)', () => {
  it('passes the signal to the provider in both stages', async () => {
    const { parser, self } = setup();
    self.script({ content: stage1() }, { content: stage2() });
    const signals: (AbortSignal | undefined)[] = [];
    const complete = self.complete.bind(self);
    self.complete = (request, options) => {
      signals.push(options?.signal);
      return complete(request, options);
    };
    const controller = new AbortController();
    await parser.parse(ctx, { text: TEXT, signal: controller.signal });
    expect(signals).toEqual([controller.signal, controller.signal]);
  });

  it('stops before stage 2 when the caller aborted during stage 1', async () => {
    const { parser, self } = setup();
    const controller = new AbortController();
    self.script({ content: stage1() }, { content: stage2() });
    const complete = self.complete.bind(self);
    self.complete = async (request, options) => {
      const response = await complete(request, options);
      controller.abort();
      return response;
    };
    await expect(
      parser.parse(ctx, { text: TEXT, signal: controller.signal }),
    ).rejects.toBeInstanceOf(LlmAbortedError);
    expect(self.calls).toHaveLength(1);
  });

  it('keeps leftEu of stage 1 when stage 2 is aborted', async () => {
    const { parser, self, mistral } = setup({ mistral: true, optIn: true });
    const controller = new AbortController();
    self.script(new LlmProviderError('self-hosted', 'unavailable'));
    mistral.script({ content: stage1() });
    const complete = mistral.complete.bind(mistral);
    mistral.complete = async (request, options) => {
      const response = await complete(request, options);
      controller.abort();
      return response;
    };
    const error: unknown = await parser
      .parse(ctx, { text: TEXT, signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmAbortedError);
    expect((error as LlmAbortedError).leftEu).toBe(true);
  });
});
