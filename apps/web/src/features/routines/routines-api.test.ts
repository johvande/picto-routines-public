import { describe, expect, it } from 'vitest';
import {
  applyRoutinePatch,
  createDraft,
  proposePatch,
  fetchPicker,
  fetchPreview,
  fetchRoutine,
  openRoutine,
  rememberPick,
  safeImageUrl,
  saveEdit,
  symbolKey,
  type Draft,
} from './routines-api';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(status: number, body?: unknown) {
  const calls: Call[] = [];
  const impl = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { impl: impl as typeof fetch, calls };
}

const CHILD = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
const set = (symbolId: string) => ({ setId: 'test-set', setVersion: '1.0.0', symbolId });

const ROUTINE_ID = '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d';

const answer = {
  routine: {
    id: ROUTINE_ID,
    title: 'Ochtend',
    locale: 'nl-BE',
    steps: [
      {
        id: 's1',
        conceptId: 'daily.get-up',
        label: 'Opstaan',
        time: '07:00',
        symbol: { kind: 'set', ...set('up') },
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
            { conceptId: 'daily.wait', symbol: { kind: 'set', ...set('wait') }, score: 0.4 },
            { conceptId: 'daily.rest', symbol: { kind: 'set', ...set('rest') }, score: 0.3 },
            { conceptId: 'play.free-play', symbol: { kind: 'set', ...set('play') }, score: 0.2 },
          ],
        },
      },
    ],
    layout: { template: 'vertical-strip', options: { doneBox: true } },
  },
  version: 1,
  labelFlags: [{ target: 'step', stepId: 's2', code: 'blocked-term' }],
  symbols: [
    { ref: set('up'), name: 'opstaan', imageUrl: 'https://symbols.example/up.svg' },
    { ref: set('wait'), name: 'wachten', imageUrl: null },
    { ref: set('rest'), name: 'rusten', imageUrl: null },
    { ref: set('play'), name: 'spelen', imageUrl: null },
  ],
};

describe('createDraft', () => {
  it('posts only the text to the child route', async () => {
    const { impl, calls } = fakeFetch(200, answer);
    await createDraft(CHILD, 'opstaan, piano', impl);
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/routines/drafts`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ text: 'opstaan, piano' });
  });

  it('encodes the child ID in the path', async () => {
    const { impl, calls } = fakeFetch(200, answer);
    await createDraft('a/b', 'opstaan', impl);
    expect(calls[0]?.url).toBe('/v1/children/a%2Fb/routines/drafts');
  });

  it('returns the steps with symbols, candidates, flags and symbol display data', async () => {
    const result = await createDraft(CHILD, 'opstaan', fakeFetch(200, answer).impl);
    if (!('draft' in result)) throw new Error('expected a draft');
    const draft: Draft = result.draft;
    expect(draft.id).toBe(ROUTINE_ID);
    expect(draft.title).toBe('Ochtend');
    expect(draft.locale).toBe('nl-BE');
    expect(draft.steps).toEqual([
      {
        id: 's1',
        conceptId: 'daily.get-up',
        label: 'Opstaan',
        time: '07:00',
        symbol: { kind: 'set', ...set('up') },
        method: 'hybrid-retrieval',
        candidates: [],
        flagged: false,
        doneBox: true,
        locationCopy: false,
      },
      {
        id: 's2',
        conceptId: 'daily.wait',
        label: 'Piano oefenen',
        time: null,
        symbol: { kind: 'unresolved' },
        method: 'hybrid-retrieval',
        candidates: [
          { conceptId: 'daily.wait', symbol: set('wait') },
          { conceptId: 'daily.rest', symbol: set('rest') },
          { conceptId: 'play.free-play', symbol: set('play') },
        ],
        flagged: true,
        doneBox: true,
        locationCopy: false,
      },
    ]);
    expect(draft.version).toBe(1);
    expect(draft.symbols[symbolKey(set('up'))]).toEqual({
      name: 'opstaan',
      imageUrl: 'https://symbols.example/up.svg',
    });
    // The whole document is kept for the next editor stories (S-23).
    expect(draft.routine).toEqual(answer.routine);
  });

  it.each([
    [400, { error: 'invalid-text' }, 'invalid-text'],
    [401, { error: 'login-required' }, 'login-required'],
    [403, { error: 'consent-required' }, 'consent-required'],
    [404, { error: 'not-found' }, 'not-found'],
    [409, { error: 'text-not-enabled' }, 'text-not-enabled'],
    [429, { error: 'llm-quota-exceeded', resetsAt: null }, 'quota-exceeded'],
    [502, { error: 'parse-failed' }, 'parse-failed'],
    [503, { error: 'llm-unavailable' }, 'unavailable'],
    [503, { error: 'routines-unavailable' }, 'unavailable'],
    [500, { error: 'draft-failed' }, 'failed'],
    [403, { error: 'forbidden-origin' }, 'failed'],
  ])('maps HTTP %i %j to %s', async (status, body, error) => {
    expect(await createDraft(CHILD, 'x', fakeFetch(status, body).impl)).toEqual({ error });
  });

  const draftOf = async (body: unknown) => {
    const result = await createDraft(CHILD, 'x', fakeFetch(200, body).impl);
    if (!('draft' in result)) throw new Error('expected a draft');
    return result.draft;
  };

  it('keeps the title flag of the label check', async () => {
    expect((await draftOf(answer)).titleFlagged).toBe(false);
    const flagged = {
      ...answer,
      labelFlags: [{ target: 'title', code: 'blocked-term' }],
    };
    const draft = await draftOf(flagged);
    expect(draft.titleFlagged).toBe(true);
    expect(draft.steps.every((s) => !s.flagged)).toBe(true);
  });

  it.each(['7:00', '24:00', '07:60', 'abc', '07:00:00', ''])(
    'treats the time %j, which is not HH:MM, as no time',
    async (time) => {
      const [first, ...rest] = answer.routine.steps;
      const body = {
        ...answer,
        routine: { ...answer.routine, steps: [{ ...first, time }, ...rest] },
      };
      expect((await draftOf(body)).steps[0]?.time).toBeNull();
    },
  );

  it('answers parse-failed for a routine without steps (the schema needs at least one)', async () => {
    const body = { ...answer, routine: { ...answer.routine, steps: [] } };
    expect(await createDraft(CHILD, 'x', fakeFetch(200, body).impl)).toEqual({
      error: 'parse-failed',
    });
  });

  it('drops an image URL that is not https or same-origin', async () => {
    const body = {
      ...answer,
      symbols: [
        { ref: set('up'), name: 'opstaan', imageUrl: 'javascript:alert(1)' },
        { ref: set('wait'), name: 'wachten', imageUrl: 'http://symbols.example/wait.svg' },
        { ref: set('rest'), name: 'rusten', imageUrl: 'data:image/svg+xml,<svg/>' },
        { ref: set('play'), name: 'spelen', imageUrl: 'https://symbols.example/play.svg' },
      ],
    };
    const { symbols } = await draftOf(body);
    expect(symbols[symbolKey(set('up'))]?.imageUrl).toBeNull();
    expect(symbols[symbolKey(set('wait'))]?.imageUrl).toBeNull();
    expect(symbols[symbolKey(set('rest'))]?.imageUrl).toBeNull();
    expect(symbols[symbolKey(set('play'))]?.imageUrl).toBe('https://symbols.example/play.svg');
  });

  it('reads the done box per step over the layout default, and the location copy', async () => {
    const [first, second] = answer.routine.steps;
    const body = {
      ...answer,
      routine: {
        ...answer.routine,
        layout: { template: 'vertical-strip' },
        steps: [
          { ...first, doneBox: true, locationCopy: true },
          { ...second, doneBox: false },
        ],
      },
    };
    const steps = (await draftOf(body)).steps;
    expect(steps.map((s) => [s.doneBox, s.locationCopy])).toEqual([
      [true, true],
      [false, false],
    ]);
  });

  it('treats an answer without a version as malformed', async () => {
    const bad = { ...answer, version: undefined };
    expect(await createDraft(CHILD, 'x', fakeFetch(200, bad).impl)).toEqual({ error: 'failed' });
  });

  it('treats a routine without an ID as malformed', async () => {
    const bad = { ...answer, routine: { ...answer.routine, id: undefined } };
    expect(await createDraft(CHILD, 'x', fakeFetch(200, bad).impl)).toEqual({ error: 'failed' });
  });

  it('treats a malformed answer as a failure', async () => {
    const bad = { ...answer, routine: { ...answer.routine, steps: [{ id: 's1' }] } };
    expect(await createDraft(CHILD, 'x', fakeFetch(200, bad).impl)).toEqual({ error: 'failed' });
  });

  it('treats a network error as a failure', async () => {
    const impl = (() => Promise.reject(new TypeError('offline'))) as typeof fetch;
    expect(await createDraft(CHILD, 'x', impl)).toEqual({ error: 'failed' });
  });
});

describe('safeImageUrl', () => {
  const origin = 'http://localhost:5173';

  it.each([
    ['https://symbols.example/up.svg', origin, 'https://symbols.example/up.svg'],
    ['/symbols/up.svg', origin, 'http://localhost:5173/symbols/up.svg'],
    ['http://localhost:5173/symbols/up.svg', origin, 'http://localhost:5173/symbols/up.svg'],
    ['http://other.example/up.svg', origin, null],
    ['javascript:alert(1)', origin, null],
    ['data:image/png;base64,AAAA', origin, null],
    ['//evil.example/up.svg', 'https://app.example', 'https://evil.example/up.svg'],
    ['/symbols/up.svg', undefined, null],
    ['http://[bad', origin, null],
  ])('%j from %j gives %j', (raw, from, expected) => {
    expect(safeImageUrl(raw, from)).toBe(expected);
  });
});

describe('saveEdit', () => {
  const edited = { ...answer, version: 2, labelFlags: [] };

  it('posts the base version and the edit to the routine versions route', async () => {
    const { impl, calls } = fakeFetch(201, edited);
    const result = await saveEdit(
      CHILD,
      ROUTINE_ID,
      1,
      { op: 'rename', stepId: 's1', label: 'Uit bed' },
      impl,
    );
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/routines/${ROUTINE_ID}/versions`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      baseVersion: 1,
      edit: { op: 'rename', stepId: 's1', label: 'Uit bed' },
    });
    if (!('draft' in result)) throw new Error('expected a draft');
    expect(result.draft.version).toBe(2);
  });

  it.each([
    [409, { error: 'version-conflict', version: 3 }, 'conflict'],
    [401, { error: 'login-required' }, 'login-required'],
    [404, { error: 'routine-not-found' }, 'not-found'],
    [422, { error: 'symbol-not-for-concept' }, 'symbol-not-for-concept'],
    [422, { error: 'last-step' }, 'last-step'],
    [422, { error: 'too-many-steps' }, 'too-many-steps'],
    [422, { error: 'symbol-not-enabled' }, 'symbol-not-enabled'],
    [422, { error: 'invalid-index' }, 'invalid-index'],
    [422, { error: 'step-not-found' }, 'step-not-found'],
    [400, { error: 'invalid-edit' }, 'invalid'],
    [500, { error: 'save-failed' }, 'failed'],
    [503, { error: 'routines-unavailable' }, 'failed'],
  ])('maps HTTP %i %j to %s', async (status, body, error) => {
    const result = await saveEdit(
      CHILD,
      ROUTINE_ID,
      1,
      { op: 'remove', stepId: 's1' },
      fakeFetch(status, body).impl,
    );
    expect(result).toEqual({ error });
  });

  it('treats a network error as a failure', async () => {
    const impl = (() => Promise.reject(new TypeError('offline'))) as typeof fetch;
    expect(await saveEdit(CHILD, ROUTINE_ID, 1, { op: 'remove', stepId: 's1' }, impl)).toEqual({
      error: 'failed',
    });
  });
});

describe('layout on the draft (S-24)', () => {
  const withLayout = (layout: unknown) => ({ ...answer, routine: { ...answer.routine, layout } });
  const layoutOf = async (layout: unknown) => {
    const result = await createDraft(CHILD, 'x', fakeFetch(200, withLayout(layout)).impl);
    if (!('draft' in result)) throw new Error('expected a draft');
    return result.draft.layout;
  };

  it('reads template, paper and options; direction and template version stay on the server', async () => {
    expect(
      await layoutOf({
        template: 'cut-out-cards',
        templateVersion: '1.1.0',
        direction: 'ltr',
        paper: { size: 'custom', widthMm: 100, heightMm: 150 },
        options: {
          cardsPerPage: 4,
          colourMode: 'bw',
          cutLines: false,
          doneArea: true,
          howToPage: true,
        },
      }),
    ).toEqual({
      template: 'cut-out-cards',
      paper: { size: 'custom', widthMm: 100, heightMm: 150 },
      options: {
        cardsPerPage: 4,
        colourMode: 'bw',
        cutLines: false,
        doneArea: true,
        howToPage: true,
      },
    });
  });

  it('gives empty options when the layout has none', async () => {
    expect(
      await layoutOf({ template: 'now-next', paper: { size: 'A5', orientation: 'landscape' } }),
    ).toEqual({
      template: 'now-next',
      paper: { size: 'A5', orientation: 'landscape' },
      options: {},
    });
  });

  it.each([
    ['no paper', { template: 'vertical-strip' }],
    ['an unknown template', { template: 'poster', paper: { size: 'A4', orientation: 'portrait' } }],
    ['an unknown paper', { template: 'now-next', paper: { size: 'A3', orientation: 'portrait' } }],
    [
      'a bad option',
      {
        template: 'now-next',
        paper: { size: 'A4', orientation: 'portrait' },
        options: { colourMode: 'sepia' },
      },
    ],
    ['no layout', undefined],
  ])('gives null for %s, so the picker is not shown', async (_name, layout) => {
    expect(await layoutOf(layout)).toBeNull();
  });

  it('sends a layout choice as a set-layout edit', async () => {
    const { impl, calls } = fakeFetch(201, { ...answer, version: 2 });
    const layout = {
      template: 'now-next' as const,
      paper: { size: 'A4' as const, orientation: 'landscape' as const },
      options: {},
    };
    await saveEdit(CHILD, ROUTINE_ID, 1, { op: 'set-layout', layout }, impl);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      baseVersion: 1,
      edit: { op: 'set-layout', layout },
    });
  });

  it('sends a title change as a set-title edit', async () => {
    const { impl, calls } = fakeFetch(201, { ...answer, version: 2 });
    await saveEdit(CHILD, ROUTINE_ID, 1, { op: 'set-title', title: 'Ochtend (vakantie)' }, impl);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      baseVersion: 1,
      edit: { op: 'set-title', title: 'Ochtend (vakantie)' },
    });
  });
});

describe('fetchPreview (S-24)', () => {
  const PNG = 'iVBORw0KGgo=';
  const ok = {
    version: 2,
    pageCount: 14,
    pages: [PNG, PNG],
    warnings: [{ code: 'label-truncated', stepId: 's1' }],
  };

  it('reads the preview of one version and gives the pages as PNG data URLs', async () => {
    const { impl, calls } = fakeFetch(200, ok);
    const signal = new AbortController().signal;
    const result = await fetchPreview(CHILD, ROUTINE_ID, 2, impl, signal);
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/routines/${ROUTINE_ID}/preview?version=2`);
    expect(calls[0]?.init?.signal).toBe(signal);
    expect(result).toEqual({
      preview: {
        version: 2,
        pageCount: 14,
        pages: [`data:image/png;base64,${PNG}`, `data:image/png;base64,${PNG}`],
        warnings: [{ code: 'label-truncated', stepId: 's1' }],
      },
    });
  });

  it.each([
    ['a page that is not base64', { ...ok, pages: ['<svg onload=x>'] }],
    ['no pages', { ...ok, pages: [] }],
    ['another version', { ...ok, version: 3 }],
    ['a page count below the pages', { ...ok, pageCount: 1 }],
  ])('answers failed for %s', async (_name, body) => {
    expect(await fetchPreview(CHILD, ROUTINE_ID, 2, fakeFetch(200, body).impl)).toEqual({
      error: 'failed',
    });
  });

  it.each([
    [
      422,
      { error: 'render-refused', reason: 'unresolved-steps' },
      { error: 'refused', reason: 'unresolved-steps' },
    ],
    [
      422,
      { error: 'render-refused', reason: 'bw-not-allowed' },
      { error: 'refused', reason: 'bw-not-allowed' },
    ],
    [422, { error: 'render-refused', reason: 'something-new' }, { error: 'failed' }],
    [409, { error: 'version-conflict', version: 3 }, { error: 'stale' }],
    [401, { error: 'login-required' }, { error: 'login-required' }],
    [503, { error: 'preview-unavailable' }, { error: 'unavailable' }],
    [503, { error: 'routines-unavailable' }, { error: 'unavailable' }],
    [500, { error: 'preview-failed' }, { error: 'failed' }],
  ])('maps HTTP %i %j', async (status, body, expected) => {
    expect(await fetchPreview(CHILD, ROUTINE_ID, 2, fakeFetch(status, body).impl)).toEqual(
      expected,
    );
  });

  it('treats a network error or an abort as a failure', async () => {
    const impl = (() => Promise.reject(new DOMException('aborted', 'AbortError'))) as typeof fetch;
    expect(await fetchPreview(CHILD, ROUTINE_ID, 2, impl)).toEqual({ error: 'failed' });
  });
});

describe('fetchRoutine', () => {
  it('reads the latest stored version of the routine', async () => {
    const { impl, calls } = fakeFetch(200, { ...answer, version: 4 });
    const result = await fetchRoutine(CHILD, ROUTINE_ID, impl);
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/routines/${ROUTINE_ID}`);
    expect(result !== 'failed' && result.version).toBe(4);
  });

  it.each([404, 500])('answers failed for HTTP %i', async (status) => {
    expect(await fetchRoutine(CHILD, ROUTINE_ID, fakeFetch(status, {}).impl)).toBe('failed');
  });
});

describe('openRoutine (S-29: a saved routine opened in the editor)', () => {
  it('answers the draft of the latest stored version', async () => {
    const result = await openRoutine(CHILD, ROUTINE_ID, fakeFetch(200, answer).impl);
    expect('draft' in result && result.draft.id).toBe(ROUTINE_ID);
  });

  it.each([
    [401, { error: 'login-required' }, 'login-required'],
    [403, { error: 'consent-required' }, 'consent-required'],
    [404, { error: 'routine-not-found' }, 'not-found'],
    [403, { error: 'forbidden-origin' }, 'failed'],
    [500, {}, 'failed'],
  ] as const)('answers HTTP %i %j as %s', async (status, body, error) => {
    expect(await openRoutine(CHILD, ROUTINE_ID, fakeFetch(status, body).impl)).toEqual({ error });
  });
});

describe('fetchPicker', () => {
  const picker = {
    categories: [
      { id: 'daily', count: 2 },
      { id: 'hygiene', count: 1 },
    ],
    results: [
      {
        conceptId: 'daily.rest',
        category: 'daily',
        ref: set('rest'),
        name: 'Rusten',
        imageUrl: 'https://symbols.example/rest.svg',
      },
      {
        conceptId: 'daily.wait',
        category: 'daily',
        ref: set('wait'),
        name: 'Wachten',
        imageUrl: 'javascript:alert(1)',
      },
    ],
  };

  it('asks for the locale, the category and the search words', async () => {
    const { impl, calls } = fakeFetch(200, picker);
    await fetchPicker('nl-BE', { category: 'daily', q: 'rust en' }, impl);
    expect(calls[0]?.url).toBe('/v1/symbols/picker?locale=nl-BE&category=daily&q=rust+en');
  });

  it('returns categories and results with safe image URLs', async () => {
    const result = await fetchPicker('nl-BE', { category: 'daily' }, fakeFetch(200, picker).impl);
    expect(result).toEqual({
      categories: picker.categories,
      results: [
        {
          conceptId: 'daily.rest',
          category: 'daily',
          symbol: set('rest'),
          name: 'Rusten',
          imageUrl: 'https://symbols.example/rest.svg',
        },
        {
          conceptId: 'daily.wait',
          category: 'daily',
          symbol: set('wait'),
          name: 'Wachten',
          imageUrl: null,
        },
      ],
    });
  });

  it.each([
    ['an error status', 503, { error: 'symbols-unavailable' }],
    ['a malformed answer', 200, { categories: 'x' }],
  ])('answers failed for %s', async (_label, status, body) => {
    expect(await fetchPicker('nl-BE', {}, fakeFetch(status, body).impl)).toBe('failed');
  });
});

describe('rememberPick', () => {
  it('puts the symbol for the concept of the child, without any account ID', async () => {
    const { impl, calls } = fakeFetch(204);
    expect(await rememberPick(CHILD, 'daily.rest', set('rest'), impl)).toBe('saved');
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/symbols/daily.rest`);
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ symbol: set('rest') });
  });

  it.each([
    [400, 'failed'],
    [401, 'login-required'],
    [403, 'failed'],
    [404, 'failed'],
    [422, 'failed'],
    [500, 'failed'],
  ] as const)('maps HTTP %i to %s', async (status, result) => {
    expect(await rememberPick(CHILD, 'daily.rest', set('rest'), fakeFetch(status).impl)).toBe(
      result,
    );
  });
});

describe('photo steps (S-26)', () => {
  const PHOTO = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
  const photoUrl = `/v1/photo-files/${PHOTO}?e=1730448000&s=abc`;
  const withPhoto = {
    ...answer,
    routine: {
      ...answer.routine,
      steps: [
        {
          ...answer.routine.steps[0],
          symbol: { kind: 'photo', photoId: PHOTO },
          match: { method: 'parent-photo', confidence: 1 },
        },
      ],
    },
    photos: [
      { photoId: PHOTO, url: photoUrl },
      { photoId: 'other', url: 'https://evil.example/x.png' },
    ],
  };

  it('reads a photo step and its signed URL', async () => {
    const result = await fetchRoutine(CHILD, ROUTINE_ID, fakeFetch(200, withPhoto).impl);
    if (result === 'failed') throw new Error('failed');
    expect(result.steps[0]?.symbol).toEqual({ kind: 'photo', photoId: PHOTO });
    expect(result.photos).toEqual({ [PHOTO]: photoUrl });
  });

  it('reads an answer without photos as no photo URLs', async () => {
    const result = await fetchRoutine(CHILD, ROUTINE_ID, fakeFetch(200, answer).impl);
    if (result === 'failed') throw new Error('failed');
    expect(result.photos).toEqual({});
  });

  it('sends a set-photo edit and names a photo the child does not have', async () => {
    const { impl, calls } = fakeFetch(201, { ...withPhoto, version: 2 });
    const saved = await saveEdit(
      CHILD,
      ROUTINE_ID,
      1,
      { op: 'set-photo', stepId: 's1', photoId: PHOTO },
      impl,
    );
    expect('draft' in saved).toBe(true);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      baseVersion: 1,
      edit: { op: 'set-photo', stepId: 's1', photoId: PHOTO },
    });
    const refused = await saveEdit(
      CHILD,
      ROUTINE_ID,
      1,
      { op: 'set-photo', stepId: 's1', photoId: PHOTO },
      fakeFetch(422, { error: 'photo-not-found' }).impl,
    );
    expect(refused).toEqual({ error: 'photo-not-found' });
  });

  it('names a deleted photo in the preview', async () => {
    const res = await fetchPreview(
      CHILD,
      ROUTINE_ID,
      2,
      fakeFetch(422, { error: 'render-refused', reason: 'photo-missing' }).impl,
    );
    expect(res).toEqual({ error: 'refused', reason: 'photo-missing' });
  });
});

describe('edit by instruction (S-30)', () => {
  const patch = { schemaVersion: '1.0.0', baseRoutineId: ROUTINE_ID, ops: [{ op: 'remove' }] };
  const PROPOSAL_ID = '1d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5a';
  const proposalAnswer = {
    patch,
    proposalId: PROPOSAL_ID,
    routine: answer.routine,
    labelFlags: answer.labelFlags,
    symbols: answer.symbols,
    photos: [],
    baseVersion: 3,
  };
  const url = `/v1/children/${CHILD}/routines/${ROUTINE_ID}/patches`;

  it('posts the base version and the instruction, and answers the routine as it would be', async () => {
    const { impl, calls } = fakeFetch(200, proposalAnswer);
    const res = await proposePatch(CHILD, ROUTINE_ID, 3, 'zwemmen na school', impl);
    expect(calls[0]?.url).toBe(url);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      baseVersion: 3,
      instruction: 'zwemmen na school',
    });
    if (!('proposal' in res)) throw new Error('no proposal');
    expect(res.proposal.baseVersion).toBe(3);
    expect(res.proposal.patch).toEqual(patch);
    expect(res.proposal.proposalId).toBe(PROPOSAL_ID);
    expect(res.proposal.after.version).toBe(3);
    expect(res.proposal.after.steps.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(res.proposal.after.steps[1]?.flagged).toBe(true);
  });

  it.each([
    [400, { error: 'invalid-instruction' }, 'invalid'],
    [400, { error: 'invalid-text' }, 'invalid'],
    [409, { error: 'version-conflict', version: 4 }, 'conflict'],
    [409, { error: 'text-not-enabled' }, 'text-not-enabled'],
    [429, { error: 'llm-quota-exceeded', resetsAt: null }, 'quota-exceeded'],
    [502, { error: 'parse-failed' }, 'parse-failed'],
    [503, { error: 'patches-unavailable' }, 'unavailable'],
    [401, { error: 'login-required' }, 'login-required'],
    [403, { error: 'consent-required' }, 'consent-required'],
    [500, { error: 'patch-failed' }, 'failed'],
  ])('maps a %i %j to %s', async (status, body, error) => {
    expect(await proposePatch(CHILD, ROUTINE_ID, 3, 'x', fakeFetch(status, body).impl)).toEqual({
      error,
    });
  });

  const proposal = { baseVersion: 3, patch, proposalId: PROPOSAL_ID, after: {} as Draft };

  it('applies the same patch on the base version and answers the stored version', async () => {
    const { impl, calls } = fakeFetch(201, { ...answer, version: 4 });
    const res = await applyRoutinePatch(CHILD, ROUTINE_ID, proposal, impl);
    expect(calls[0]?.url).toBe(`${url}/apply`);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      baseVersion: 3,
      patch,
      proposalId: PROPOSAL_ID,
    });
    expect('draft' in res && res.draft.version).toBe(4);
  });

  it.each([
    [409, { error: 'version-conflict', version: 4 }, 'conflict'],
    [409, { error: 'proposal-expired' }, 'refused'],
    [403, { error: 'consent-required' }, 'consent-required'],
    [422, { error: 'step-not-found' }, 'refused'],
    [422, { error: 'last-step' }, 'refused'],
    [400, { error: 'invalid-patch' }, 'refused'],
    [500, { error: 'save-failed' }, 'failed'],
  ])('maps an apply %i %j to %s', async (status, body, error) => {
    const res = await applyRoutinePatch(CHILD, ROUTINE_ID, proposal, fakeFetch(status, body).impl);
    expect(res).toEqual({ error });
  });
});
