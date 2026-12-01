import type { Page, Route } from '@playwright/test';

// Fake answers for the API routes the routine editor calls (S-22, S-23). Shapes follow the API
// routines, accounts and symbols modules. The routine is kept here with its versions, so each
// edit answers the next version like the real route (one version per edit, 409 on an old
// base). Any other request that leaves the vite server is aborted, so a test can never reach
// a real API, model or outside host.

export const CHILD_ID = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
export const ROUTINE_ID = '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d';
// A neutral set ID: no real set name outside packages/symbols adapters (set-neutrality test).
const set = (symbolId: string) => ({ setId: 'test-set', setVersion: '1.0.0', symbolId });
/** Same-origin test pictures, so the picker shows images (served below). */
const image = (symbolId: string) => `/test-symbols/${symbolId}.svg`;

/** A child as GET /v1/children answers it. */
export interface Child {
  id: string;
  nickname: string;
  ageBand: string | null;
  consent: { given: boolean; wordingVersion: string };
}

/** The one child the fake knows unless a test passes `children`. */
export const LUKAS: Child = {
  id: CHILD_ID,
  nickname: 'Lukas',
  ageBand: null,
  consent: { given: true, wordingVersion: '1' },
};

/** The symbols the fake knows: name and category per symbol ID, and its concept. */
const CATALOG: Record<string, { conceptId: string; name: string; category: string }> = {
  'get-up': { conceptId: 'daily.get-up', name: 'Opstaan', category: 'daily' },
  wait: { conceptId: 'daily.wait', name: 'Wachten', category: 'daily' },
  rest: { conceptId: 'daily.rest', name: 'Rusten', category: 'daily' },
  'brush-teeth': { conceptId: 'hygiene.brush-teeth', name: 'Tanden poetsen', category: 'hygiene' },
  'wash-hands': { conceptId: 'hygiene.wash-hands', name: 'Handen wassen', category: 'hygiene' },
  play: { conceptId: 'play.free-play', name: 'Vrij spelen', category: 'play' },
};

const draftRoutine = () => ({
  schemaVersion: '1.0.0',
  id: ROUTINE_ID,
  childId: CHILD_ID,
  title: 'Ochtend',
  locale: 'nl-BE',
  steps: [
    {
      id: 's1',
      conceptId: 'daily.get-up',
      label: 'Opstaan',
      time: '07:00',
      symbol: { kind: 'set', ...set('get-up') },
      match: { method: 'hybrid-retrieval', confidence: 0.9 },
    },
    {
      id: 's2',
      conceptId: 'hygiene.brush-teeth',
      label: 'Tanden poetsen',
      symbol: { kind: 'set', ...set('brush-teeth') },
      match: { method: 'hybrid-retrieval', confidence: 0.92 },
    },
    {
      id: 's3',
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
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
});

type Step = Record<string, unknown> & { id: string };
type Routine = Omit<ReturnType<typeof draftRoutine>, 'steps'> & { steps: Step[] };

/** Display data for every known symbol, lower case like the API's keyword names. */
const symbolsOf = () =>
  Object.keys(CATALOG).map((symbolId) => ({
    ref: set(symbolId),
    name: CATALOG[symbolId]?.name.toLowerCase() ?? symbolId,
    imageUrl: null,
  }));

/** The edit operations of the API (apps/api/src/modules/routines/edits.ts), simplified. */
function applyEdit(routine: Routine, edit: Record<string, unknown>): Routine {
  const steps = [...routine.steps];
  const at = steps.findIndex((s) => s.id === edit['stepId']);
  const pick = { method: 'parent-pick', confidence: 1 };
  switch (edit['op']) {
    case 'rename':
      steps[at] = { ...steps[at]!, label: edit['label'] };
      break;
    case 'move': {
      const [moved] = steps.splice(at, 1);
      steps.splice(Number(edit['toIndex']), 0, moved!);
      break;
    }
    case 'remove':
      steps.splice(at, 1);
      break;
    case 'add': {
      const next = Math.max(...steps.map((s) => Number(s.id.slice(1)))) + 1;
      steps.splice(Number(edit['index']), 0, {
        id: `s${next}`,
        conceptId: edit['conceptId'],
        label: edit['label'],
        symbol: { kind: 'set', ...(edit['symbol'] as object) },
        match: pick,
      });
      break;
    }
    case 'swap':
      steps[at] = {
        ...steps[at]!,
        conceptId: edit['conceptId'],
        symbol: { kind: 'set', ...(edit['symbol'] as object) },
        match: pick,
      };
      break;
    case 'set-photo':
      steps[at] = {
        ...steps[at]!,
        symbol: { kind: 'photo', photoId: edit['photoId'] },
        match: { method: 'parent-photo', confidence: 1 },
      };
      break;
    case 'set-time': {
      const next = { ...steps[at]! };
      if (edit['time'] === null) delete next['time'];
      else next['time'] = edit['time'];
      steps[at] = next;
      break;
    }
    case 'set-done-box':
      steps[at] = { ...steps[at]!, doneBox: edit['value'] };
      break;
    case 'set-location-copy':
      steps[at] = { ...steps[at]!, locationCopy: edit['value'] };
      break;
    case 'set-layout':
      return { ...routine, layout: edit['layout'] as Routine['layout'] };
    case 'set-title':
      return { ...routine, title: String(edit['title']) };
  }
  return { ...routine, steps };
}

/** A white 1 by 1 PNG standing in for a rendered page (S-24). */
const PAGE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

/** A signed URL on the API's photo file route, in its exact shape (S-26). */
const photoUrl = (id: string) => `/v1/photo-files/${id}?e=1999999999&s=test-signature`;

const draftAnswer = (routine: Routine, version: number, titleFlagged = false) => ({
  routine,
  labelFlags: titleFlagged ? [{ target: 'title' }] : [],
  symbols: symbolsOf(),
  // Like the API: a signed URL for each photo step.
  photos: routine.steps.flatMap((s) => {
    const symbol = s['symbol'] as { kind?: unknown; photoId?: unknown };
    return symbol.kind === 'photo' && typeof symbol.photoId === 'string'
      ? [{ photoId: symbol.photoId, url: photoUrl(symbol.photoId) }]
      : [];
  }),
  version,
});

export interface FakeApi {
  /** Bodies of the edit requests, in order. */
  edits: { baseVersion: number; edit: Record<string, unknown> }[];
  /** Number of draft requests. */
  drafts: number;
  /** Picker requests, as their query strings. */
  pickerQueries: string[];
  /** The stored versions of the routine, version 1 first. */
  versions: Routine[];
  /** Versions the preview route was asked for, in order (S-24). */
  previews: number[];
  /** Photo uploads (S-26): the Content-Type and the body bytes, in order. */
  uploads: { contentType: string; body: Buffer }[];
  /** Photo IDs the delete route was asked for (S-26). */
  photoDeletes: string[];
  /** Versions the export route was asked for, in order (S-25). */
  exports: number[];
  /** Snapshot names by version (S-29). */
  names: Record<number, string>;
  /** The routine was deleted (S-29). */
  deleted: boolean;
  /** Number of duplicate requests (S-29). */
  duplicates: number;
  /** Bodies of the change-by-instruction proposals (S-30). */
  patchProposals: { baseVersion: number; instruction: string }[];
  /** Bodies of the patch applies (S-30). */
  patchApplies: { baseVersion: number; patch: unknown; proposalId: string }[];
  /** Reads of the saved routine and of its version list (GET), so a test sees a new editor. */
  routineReads: number;
  /** Stored PDFs of the child (issue #68). */
  storedPdfs: StoredPdfFake[];
  /** PDF IDs the stored-PDF delete route was asked for (issue #68). */
  pdfDeletes: string[];
}

export interface StoredPdfFake {
  id: string;
  routineId: string;
  version: number;
  pageCount: number;
  byteSize: number;
  createdAt: string;
  url: string;
  expiresAt: string;
}

/** The ID the fake propose route answers; apply must send it back (S-30). */
const PROPOSAL_ID = '1d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5a';

/**
 * The fake model's answer to any instruction (S-30): a swimming lesson after brushing teeth.
 * Real answers come from prompt edit-patch through the API; this is the same shape.
 */
const swimPatch = {
  schemaVersion: '1.0.0',
  baseRoutineId: ROUTINE_ID,
  ops: [
    {
      op: 'add',
      afterStepId: 's2',
      step: { id: 's4', conceptId: 'sport.swimming-lesson', label: 'Zwemles', time: '16:00' },
    },
  ],
};

/** The routine after swimPatch, with the picture "retrieval" found for the new step. */
function withSwim(routine: Routine): Routine {
  const steps = [...routine.steps];
  const at = steps.findIndex((s) => s.id === 's2') + 1;
  steps.splice(at, 0, {
    id: 's4',
    conceptId: 'sport.swimming-lesson',
    conceptFromHint: true,
    label: 'Zwemles',
    symbol: { kind: 'set', ...set('play') },
    match: { method: 'hybrid-retrieval', confidence: 0.9 },
    time: '16:00',
  });
  return { ...routine, steps };
}

function storedPdfFake(version: number): StoredPdfFake {
  const id = `5d0f0f0e-0000-4000-8000-${String(version).padStart(12, '0')}`;
  return {
    id,
    routineId: ROUTINE_ID,
    version,
    pageCount: 1,
    byteSize: FAKE_PDF.byteLength,
    createdAt: '2026-11-01T08:00:00.000Z',
    url: `/v1/pdf-files/${id}?e=1999999999&s=test-signature`,
    expiresAt: '2026-11-01T08:05:00.000Z',
  };
}

/** A one-page PDF standing in for the rendered routine (S-25). */
export const FAKE_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
);

const json = (route: Route, status: number, body?: unknown) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: body === undefined ? '' : JSON.stringify(body),
  });

const SVG = (label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#eee"/><text x="4" y="36" font-size="10">${label}</text></svg>`;

/**
 * Installs the fakes. `draft: 'unavailable'` makes the draft route answer 503; with
 * `editGate` an edit answers only once the test resolves that promise; `conflictOnce` makes
 * the first edit answer 409 as if another window stored version 2 first; `previewRefusal`
 * makes the preview route refuse with that render reason (S-24).
 */
export async function fakeApi(
  page: Page,
  options: {
    draft?: 'ok' | 'unavailable';
    editGate?: Promise<void>;
    conflictOnce?: boolean;
    previewRefusal?: string;
    /** IDs of the child's photos the photo list starts with (S-26). */
    photos?: string[];
    /** With it a photo upload answers only once the test resolves that promise (S-26). */
    uploadGate?: Promise<void>;
    /** The routine is already saved with two versions (S-29): v1 the draft, v2 renamed. */
    saved?: boolean;
    /** `out`: /v1/auth/me answers that nobody is logged in. Default `in`. */
    session?: 'in' | 'out';
    /** The parent's children, in order. Default: Lukas only. */
    children?: Child[];
    /** With it a draft answers only once the test resolves that promise. */
    draftGate?: Promise<void>;
    /** `fail-once`: the first POST /v1/children answers 500; `unauthorized`: always 401. */
    addChild?: 'fail-once' | 'unauthorized';
    /** `outdated`: the consent route answers 409 (the wording changed). */
    consent?: 'outdated';
    /**
     * The stored consent of the default child says given, but it was withdrawn elsewhere: the
     * draft route answers consent-required until consent is given again.
     */
    consentWithdrawn?: boolean;
    /**
     * Answers for picker searches (`q=`, story 3: the open card searches its label): the
     * lower-case query to the symbol IDs answered, in order, repeats kept. Other searches
     * match the names.
     */
    pickerSearch?: Record<string, string[]>;
    /** The first draft says the label check flagged the routine title (LLM-09). */
    titleFlagged?: boolean;
    /** Every picker search (`q=`) answers 500; browsing a category still works. */
    pickerSearchFails?: boolean;
    /** A picker search for this lower-case query answers only once the promise resolves. */
    pickerGates?: Record<string, Promise<void>>;
  } = {},
): Promise<FakeApi> {
  const calls: FakeApi = {
    edits: [],
    drafts: 0,
    pickerQueries: [],
    versions: [],
    previews: [],
    uploads: [],
    photoDeletes: [],
    exports: [],
    names: {},
    deleted: false,
    duplicates: 0,
    patchProposals: [],
    patchApplies: [],
    routineReads: 0,
    storedPdfs: [],
    pdfDeletes: [],
  };
  if (options.saved) {
    const first = draftRoutine() as Routine;
    calls.versions = [
      first,
      applyEdit(first, { op: 'rename', stepId: 's1', label: 'Wakker worden' }),
    ];
    calls.storedPdfs = [storedPdfFake(2)];
  }
  const photos = [...(options.photos ?? [])];
  const photosUrl = `/v1/children/${CHILD_ID}/photos`;
  const photoView = (id: string) => ({
    id,
    width: 1024,
    height: 1024,
    createdAt: '2026-11-01T08:00:00.000Z',
    url: photoUrl(id),
    expiresAt: '2026-11-01T08:05:00.000Z',
  });
  let conflict = options.conflictOnce ?? false;
  // The parent's children, changed by add and consent like the accounts module.
  const children: Child[] = structuredClone(options.children ?? [LUKAS]);
  let addFails = options.addChild === 'fail-once';
  let withdrawn = options.consentWithdrawn ?? false;
  const routineUrl = `/v1/children/${CHILD_ID}/routines/${ROUTINE_ID}`;
  await page.context().route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort();
    if (url.pathname.startsWith('/test-symbols/')) {
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: SVG(url.pathname.slice('/test-symbols/'.length, -'.svg'.length)),
      });
    }
    if (!url.pathname.startsWith('/v1/')) return route.fallback();
    const method = route.request().method();
    // Like Fastify 5: a JSON content type with an empty body is refused before any route.
    const contentType = route.request().headers()['content-type'] ?? '';
    if (
      contentType.startsWith('application/json') &&
      (route.request().postDataBuffer()?.length ?? 0) === 0
    ) {
      return json(route, 400, {
        statusCode: 400,
        code: 'FST_ERR_CTP_EMPTY_JSON_BODY',
        error: 'Bad Request',
        message: "Body cannot be empty when content-type is set to 'application/json'",
      });
    }
    // Logged in unless `session: 'out'`; a test can still route /v1/auth/me itself (page.route
    // wins over this one).
    if (url.pathname === '/v1/auth/me' && method === 'GET') {
      return json(route, 200, {
        user:
          options.session === 'out'
            ? null
            : { id: 'u1', email: 'ouder@example.org', emailVerified: true },
      });
    }
    if (url.pathname === '/v1/auth/logout' && method === 'POST') return json(route, 200, {});
    if (url.pathname === '/v1/children' && method === 'GET') {
      return json(route, 200, { children });
    }
    const oneChild = /^\/v1\/children\/([^/]+)$/.exec(url.pathname);
    if (oneChild && method === 'GET') {
      const child = children.find((c) => c.id === oneChild[1]);
      return child ? json(route, 200, { child }) : json(route, 404, { error: 'not-found' });
    }
    if (url.pathname === '/v1/children' && method === 'POST') {
      if (options.addChild === 'unauthorized') return json(route, 401, { error: 'unauthorized' });
      if (addFails) {
        addFails = false;
        return json(route, 500, { error: 'internal' });
      }
      const body = route.request().postDataJSON() as { nickname: string; ageBand?: string };
      // The routine routes answer for CHILD_ID, so the first child added gets that ID.
      const id = children.some((c) => c.id === CHILD_ID)
        ? `c0c0c0c0-0000-4000-8000-${String(children.length + 1).padStart(12, '0')}`
        : CHILD_ID;
      const child: Child = {
        id,
        nickname: body.nickname.normalize('NFC').trim(),
        ageBand: body.ageBand ?? null,
        consent: { given: false, wordingVersion: '1' },
      };
      children.push(child);
      return json(route, 201, { child });
    }
    const consent = /^\/v1\/children\/([^/]+)\/consent$/.exec(url.pathname);
    if (consent && method === 'POST') {
      const child = children.find((c) => c.id === consent[1]);
      if (!child) return json(route, 404, { error: 'not-found' });
      if (options.consent === 'outdated') return json(route, 409, { error: 'wording-outdated' });
      child.consent = { ...child.consent, given: true };
      if (child.id === CHILD_ID) withdrawn = false;
      return json(route, 200, { child });
    }
    if (url.pathname === `/v1/children/${CHILD_ID}/routines/drafts` && method === 'POST') {
      calls.drafts += 1;
      await options.draftGate;
      // Like the routines module: no draft without the child's consent (PRV-02).
      const owner = children.find((c) => c.id === CHILD_ID);
      if (!owner) return json(route, 404, { error: 'not-found' });
      if (withdrawn || !owner.consent.given) {
        return json(route, 403, { error: 'consent-required' });
      }
      if (options.draft === 'unavailable') return json(route, 503, { error: 'llm-unavailable' });
      calls.versions = [draftRoutine() as Routine];
      return json(route, 200, draftAnswer(calls.versions[0]!, 1, options.titleFlagged));
    }
    // S-29: the child's saved routines, duplicate, delete, history, restore and names.
    const routinesUrl = `/v1/children/${CHILD_ID}/routines`;
    if (url.pathname === routinesUrl && method === 'GET') {
      const latest = calls.versions.at(-1);
      const routines =
        calls.deleted || !latest
          ? []
          : [
              {
                id: ROUTINE_ID,
                title: latest['title'],
                version: calls.versions.length,
                versionCount: calls.versions.length,
                stepCount: latest.steps.length,
                createdAt: '2026-10-01T07:00:00.000Z',
                updatedAt: '2026-10-02T07:00:00.000Z',
                names: Object.keys(calls.names)
                  .map(Number)
                  .sort((a, b) => a - b)
                  .map((v) => calls.names[v]),
              },
            ];
      return json(route, 200, { routines });
    }
    if (url.pathname === routineUrl && method === 'DELETE') {
      calls.deleted = true;
      return route.fulfill({ status: 204 });
    }
    if (url.pathname === `${routineUrl}/duplicates` && method === 'POST') {
      calls.duplicates += 1;
      return json(route, 201, { id: 'dddddddd-1d2f-4a3b-8c4d-5e6f7a8b9c0d', version: 1 });
    }
    if (url.pathname === `${routineUrl}/versions` && method === 'GET') {
      calls.routineReads += 1;
      return json(route, 200, {
        title: calls.versions.at(-1)?.['title'] ?? null,
        versions: calls.versions
          .map((v, i) => ({
            version: i + 1,
            savedAt: `2026-10-0${i + 1}T07:00:00.000Z`,
            stepCount: v.steps.length,
            name: calls.names[i + 1] ?? null,
          }))
          .reverse(),
      });
    }
    const restore = /\/versions\/(\d+)\/restore$/.exec(url.pathname);
    if (restore && url.pathname.startsWith(routineUrl) && method === 'POST') {
      const from = calls.versions[Number(restore[1]) - 1]!;
      calls.versions.push(structuredClone(from));
      return json(route, 201, { version: calls.versions.length, restoredFrom: Number(restore[1]) });
    }
    const naming = /\/versions\/(\d+)\/name$/.exec(url.pathname);
    if (naming && url.pathname.startsWith(routineUrl)) {
      const version = Number(naming[1]);
      if (method === 'DELETE') {
        delete calls.names[version];
        return route.fulfill({ status: 204 });
      }
      const { name } = route.request().postDataJSON() as { name: string };
      calls.names[version] = name.trim();
      return json(route, 200, { version, name: name.trim() });
    }
    // S-30: propose stores nothing; apply stores the patched routine as the next version.
    if (url.pathname === `${routineUrl}/patches` && method === 'POST') {
      const body = route.request().postDataJSON() as FakeApi['patchProposals'][number];
      calls.patchProposals.push(body);
      if (body.baseVersion !== calls.versions.length) {
        return json(route, 409, { error: 'version-conflict', version: calls.versions.length });
      }
      const answer = draftAnswer(withSwim(calls.versions.at(-1)!), body.baseVersion);
      return json(route, 200, {
        patch: swimPatch,
        proposalId: PROPOSAL_ID,
        routine: answer.routine,
        labelFlags: [],
        symbols: answer.symbols,
        photos: [],
        baseVersion: body.baseVersion,
      });
    }
    if (url.pathname === `${routineUrl}/patches/apply` && method === 'POST') {
      const body = route.request().postDataJSON() as FakeApi['patchApplies'][number];
      calls.patchApplies.push(body);
      if (body.proposalId !== PROPOSAL_ID) return json(route, 409, { error: 'proposal-expired' });
      if (body.baseVersion !== calls.versions.length) {
        return json(route, 409, { error: 'version-conflict', version: calls.versions.length });
      }
      const next = withSwim(calls.versions.at(-1)!);
      calls.versions.push(next);
      return json(route, 201, draftAnswer(next, calls.versions.length));
    }
    if (url.pathname === `${routineUrl}/versions` && method === 'POST') {
      const body = route.request().postDataJSON() as FakeApi['edits'][number];
      calls.edits.push(body);
      await options.editGate;
      if (conflict) {
        // Another window stored a version first.
        conflict = false;
        const latest = calls.versions.at(-1)!;
        calls.versions.push({ ...latest, title: 'Ochtend' });
      }
      if (body.baseVersion !== calls.versions.length) {
        return json(route, 409, { error: 'version-conflict', version: calls.versions.length });
      }
      const next = applyEdit(calls.versions.at(-1)!, body.edit);
      calls.versions.push(next);
      return json(route, 201, draftAnswer(next, calls.versions.length));
    }
    if (url.pathname === `${routineUrl}/preview` && method === 'GET') {
      // Like the API: only the latest version, two pages of the "real PDF".
      const version = Number(url.searchParams.get('version'));
      calls.previews.push(version);
      if (version !== calls.versions.length) {
        return json(route, 409, { error: 'version-conflict', version: calls.versions.length });
      }
      if (options.previewRefusal) {
        return json(route, 422, { error: 'render-refused', reason: options.previewRefusal });
      }
      return json(route, 200, { version, pageCount: 2, pages: [PAGE_PNG, PAGE_PNG], warnings: [] });
    }
    // S-25: the export route stores one PDF per version and answers its signed URL; the file
    // route answers the PDF bytes, like the API.
    if (url.pathname === `${routineUrl}/exports` && method === 'POST') {
      const { version } = route.request().postDataJSON() as { version: number };
      calls.exports.push(version);
      if (version !== calls.versions.length) {
        return json(route, 409, { error: 'version-conflict', version: calls.versions.length });
      }
      const pdf = storedPdfFake(version);
      if (!calls.storedPdfs.some((p) => p.id === pdf.id)) calls.storedPdfs.push(pdf);
      return json(route, 201, { pdf });
    }
    // Issue #68: the child's stored PDFs on the server, list and delete.
    const pdfsUrl = `/v1/children/${CHILD_ID}/pdfs`;
    if (url.pathname === pdfsUrl && method === 'GET') {
      return json(route, 200, { pdfs: calls.storedPdfs });
    }
    if (url.pathname.startsWith(`${pdfsUrl}/`) && method === 'DELETE') {
      const id = url.pathname.slice(pdfsUrl.length + 1);
      calls.pdfDeletes.push(id);
      calls.storedPdfs = calls.storedPdfs.filter((p) => p.id !== id);
      return route.fulfill({ status: 204 });
    }
    if (url.pathname.startsWith('/v1/pdf-files/') && method === 'GET') {
      // Same fixed name as the real file route: never a routine title.
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'content-disposition': 'inline; filename="routine.pdf"' },
        body: FAKE_PDF,
      });
    }
    if (url.pathname === routineUrl && method === 'GET') {
      calls.routineReads += 1;
      return json(route, 200, draftAnswer(calls.versions.at(-1)!, calls.versions.length));
    }
    // S-26: the child's photos, uploads, deletes and the signed file route.
    if (url.pathname === photosUrl && method === 'GET') {
      return json(route, 200, { photos: photos.map(photoView) });
    }
    if (url.pathname === photosUrl && method === 'POST') {
      calls.uploads.push({
        contentType: route.request().headers()['content-type'] ?? '',
        body: route.request().postDataBuffer() ?? Buffer.alloc(0),
      });
      await options.uploadGate;
      const id = `a1b2c3d4-0000-4000-8000-${String(photos.length + 1).padStart(12, '0')}`;
      photos.unshift(id);
      return json(route, 201, { photo: photoView(id) });
    }
    if (url.pathname.startsWith(`${photosUrl}/`) && method === 'DELETE') {
      const id = url.pathname.slice(photosUrl.length + 1);
      calls.photoDeletes.push(id);
      photos.splice(photos.indexOf(id), 1);
      return route.fulfill({ status: 204 });
    }
    if (url.pathname.startsWith('/v1/photo-files/') && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(PAGE_PNG, 'base64'),
      });
    }
    if (url.pathname === '/v1/symbols/picker' && method === 'GET') {
      calls.pickerQueries.push(url.search);
      const category = url.searchParams.get('category') ?? '';
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      if (q !== '') await options.pickerGates?.[q];
      if (q !== '' && options.pickerSearchFails) return json(route, 500, { error: 'failed' });
      const entries = Object.entries(CATALOG);
      const counts = new Map<string, number>();
      for (const [, e] of entries) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
      const view = ([symbolId, e]: [
        string,
        { conceptId: string; name: string; category: string },
      ]) => ({
        conceptId: e.conceptId,
        category: e.category,
        ref: set(symbolId),
        name: e.name,
        imageUrl: image(symbolId),
      });
      const answered = q === '' ? undefined : options.pickerSearch?.[q];
      const results = answered
        ? answered.map((symbolId) => view([symbolId, CATALOG[symbolId]!]))
        : category === '' && q === ''
          ? []
          : entries
              .filter(([, e]) => category === '' || e.category === category)
              .filter(([, e]) => q === '' || e.name.toLowerCase().includes(q))
              .map(view);
      return json(route, 200, {
        categories: [...counts].map(([id, count]) => ({ id, count })),
        results,
      });
    }
    return json(route, 404, { error: 'not-found' });
  });
  return calls;
}
