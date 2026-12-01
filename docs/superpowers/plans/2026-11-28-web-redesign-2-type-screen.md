# Web redesign story 2: the type screen — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A logged-in parent opens the app on `/` and lands straight on "type your routine": "For: Lukas ▾" above a large text box and a "Make cards" button, with an inline "add child" and inline consent the first time, and a calm "Making cards…" state while the draft is made.

**Architecture:** `/` becomes a session switch (login when logged out, the routine editor when logged in). The editor's capture form is rewritten as a new `TypeScreen` view with the shadcn kit; the step list, preview, layout and export below it stay as they are until stories 3 and 4. The editor stops writing the address bar behind the router's back (`showAddress`): it hands each new address to its route, which calls `navigate(…, { replace: true })` and keeps the same editor mounted through an "editor session" key in the history state.

**Tech Stack:** React 19, React Router 8 (declarative), Tailwind v4 + shadcn/ui (Radix), react-intl, Vitest, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-11-28-web-redesign-design.md` (sections 5.1, 5.2, 6.1, 6.4 "Routine URL lifecycle", 6.5, 6.6 story 2). Story 1 (PR #106) is the base: this branch is stacked on `story/105-web-foundation`.

## Global Constraints

- Every user-facing string goes through ICU MessageFormat in `packages/i18n/messages/{nl,en}.json`, with a `_meta.review` entry `"draft-llm"` for each new **or changed** key. No hard-coded UI text; no therapy, treatment or medical claims (PRV-07).
- Logical CSS and logical Tailwind utilities only; `src/styles/logical-classes.test.ts` must pass on every new file (I18N-04).
- WCAG 2.2 AA; axe (`wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa`) on every changed screen. Touch targets at least 48 px (`min-h-12`). Nicknames always inside `<bdi>`.
- Tokens only (story 1 `src/styles/tokens.css`): page `bg-page`, surface `bg-surface`, `text-ink`, `text-muted` **only on surface**, `border-line`, inputs `border-line-strong`, accent `bg-accent text-accent-ink`, `bg-accent-soft`, `bg-unsure-soft text-unsure-ink`, `text-danger`. Pills (`rounded-full`) for buttons and choices; cards `rounded-xl`.
- One primary action per screen ("Make cards").
- No outside network calls; no telemetry; no routine text, labels or nicknames in logs (CLAUDE.md §9).
- Only the child **ID** is stored on the device (`localStorage` key `picto.lastChild`), never a nickname or content.
- Keep as they are: every `*-api.ts`, `editor-state.ts` (except `newRoutineAddress`), `patch-flow.ts`, `export-flow.ts`, `preview-state.ts`, `StepList.tsx`, `PreviewPanel.tsx`, `LayoutPicker.tsx`, `ExportPanel.tsx`, `InstructionPanel.tsx`, `SymbolPicker.tsx`, `PhotoPicker.tsx`.
- The voice button is **not** shown in this story: `VoiceInputButton` has no recorder behind it yet (S-28). Leave room for it next to "Make cards"; do not render it.
- Tests run with: `pnpm lint`, `pnpm typecheck`, `pnpm --filter @picto/web test`, and from `apps/web`: `npx playwright test <spec>` (4 projects: chromium/webkit × phone/desktop). `routine-edit.spec.ts:326` on webkit-phone fails on `main` too (pre-existing); ignore it, nothing else.

## Review Focus

1. **A stale or foreign `?child=` or stored child** (deleted child, another parent's ID, garbage): the screen opens for the stored child if it is still the parent's, else the first child; never an error. → Task 1 tests.
2. **Leaving a routine via the menu's "New routine"** while cards are on screen: an empty text box for the same child, no full page reload, no leftover cards. → Task 2 e2e.
3. **Reload and Back after cards exist:** reload on `/routines/:id?child=…` reopens the routine; Back leaves the editor (history replace) and never shows an empty form with the old address. → Task 2 e2e.
4. **First-time parent with no child, then a failing add or consent** (nickname over 40 characters, network failure, consent `outdated`): the error shows inline and the typed text and nickname stay. → Task 4 tests.
5. **Drafting takes 10–30 s:** the text stays visible and readable but not editable, "Making cards…" is announced once (polite), the button keeps focus and a second press does nothing. → Task 3 tests.

---

### Task 0 (controller): issue, branch, worktree

- [ ] Create the GitHub issue "Web redesign story 2: the type screen" with the acceptance criteria from Tasks 1–5 (one line each) and the epic reference E11 / W-02 in `docs/backlog.md`.
- [ ] `git worktree add ~/picto-wr2 -b story/<issue>-type-screen story/105-web-foundation`; commit this plan as `docs/superpowers/plans/2026-11-28-web-redesign-2-type-screen.md`.
- [ ] Run `pnpm install` in the worktree.

---

### Task 1: Last used child on the device

**Files:**
- Create: `apps/web/src/features/routines/last-child.ts`
- Test: `apps/web/src/features/routines/last-child.test.ts`
- Modify: `apps/web/src/features/auth/auth-api.ts` (`logOut` also forgets the last child, next to `clearSavedPdfs` at line 88) and the account deletion path wherever it calls `clearSavedPdfs` (S-33)
- Test: `apps/web/src/features/auth/auth-api.test.ts`
- Modify: `docs/privacy-requirements.md` (the data inventory table: a row for `picto.lastChild` next to the "PDFs kept on the parent's device" row — what: one child ID; who: the web app when a child is chosen; why: open the type screen on the last used child; where: `localStorage` of that browser only, never sent; how long: until logout, account deletion on that device, or clearing site data)

**Interfaces:**
- Produces:
  - `export const LAST_CHILD_KEY = 'picto.lastChild'`
  - `type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>`
  - `readLastChild(store?: KeyValueStore): string | undefined` — default `window.localStorage`; returns undefined when storage is missing or throws (private mode).
  - `rememberChild(childId: string, store?: KeyValueStore): void` — never throws.
  - `forgetLastChild(store?: KeyValueStore): void` — never throws.
  - `chooseChild(children: readonly Child[], fromAddress: string | undefined, stored: string | undefined): string | undefined` — the `fromAddress` ID if it is one of `children`, else `stored` if it is, else the first child's ID, else undefined.

- [ ] **Step 1: Write the failing tests** (`last-child.test.ts`, with an in-memory store object):
  - `chooseChild([a, b], 'b', 'a')` → `'b'` (address wins)
  - `chooseChild([a, b], 'zzz', 'b')` → `'b'` (foreign address ignored, stored used)
  - `chooseChild([a, b], undefined, 'gone')` → `'a'` (stored child deleted → first)
  - `chooseChild([], 'a', 'a')` → `undefined`
  - `rememberChild('c1', store)` then `readLastChild(store)` → `'c1'`; the store holds exactly one key, `picto.lastChild`, whose value is `'c1'`.
  - a store whose methods throw: `readLastChild` → `undefined`, `rememberChild`/`forgetLastChild` do not throw.
  - `auth-api.test.ts`: after `logOut(fetchImpl)` resolves (200) **and** after it rejects (500), `localStorage.getItem('picto.lastChild')` is `null` (use the test's existing storage setup or `vi.stubGlobal`).
- [ ] **Step 2:** `pnpm --filter @picto/web test last-child auth-api` → FAIL (module not found / key still present).
- [ ] **Step 3:** Implement `last-child.ts`; in `logOut`, call `forgetLastChild()` at the same point the saved PDFs are deleted (before the server call, so an offline logout also forgets it).
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5: Commit** `feat(web): remember the last used child on the device (ID only)`.

---

### Task 2: `/` is the type screen; routine addresses through the router

**Files:**
- Modify: `apps/web/src/App.tsx` (routes, `HomeRoute`, `EditorRoute`; remove `HomeScreen`'s link list `HOME_LINKS`/`HomeMenu`/`HomePage`)
- Modify: `apps/web/src/features/routines/RoutineEditorPage.tsx` (remove `showAddress`; add `onAddress`; read `childId`/`routineId` once per mount; use `chooseChild` + `rememberChild`)
- Modify: `apps/web/src/features/routines/editor-state.ts` (`newRoutineAddress` → `/?child=…`)
- Modify: `apps/web/src/components/TopBar.tsx` (entries via `<Link>`; "Nieuwe routine" → `/`)
- Modify: `apps/web/src/features/children/ChildStartPage.tsx:125`, `apps/web/src/features/routines/RoutineListPage.tsx:217` (links to `/?child=…`)
- Modify: `apps/web/e2e/fake-api.ts` (option `session?: 'in' | 'out'`, default `'in'`)
- Modify tests: `App.test.tsx`, `RoutineEditorPage` tests that use `showAddress`, `TopBar.test.tsx`, `e2e/staging-smoke.spec.ts` (`/` logged out shows the login heading `auth.login.title`), any e2e that relied on `/me` answering logged out by default (pass `session: 'out'`).
- Create: `apps/web/e2e/type-screen.spec.ts`

**Interfaces:**
- Consumes: Task 1 `chooseChild`, `readLastChild`, `rememberChild`.
- Produces:
  - `RoutineEditorPage` props: `{ childId?: string; routineId?: string; fetchImpl?: typeof fetch; onAddress?: (address: string) => void }`. `childId` and `routineId` are read on mount only; a different address from outside remounts the page (new key).
  - `interface EditorLocationState { editorSession: string }` (exported from `App.tsx`).
  - `newRoutineAddress(childId) === '/?child=' + encodeURIComponent(childId)`.
  - fake API: `fakeApi(page, { session: 'out' })` answers `/v1/auth/me` with `{ user: null }`; default answers `{ user: { id: 'u1', email: 'ouder@example.org', emailVerified: true } }`.

Routing decisions (from spec 6.4, pinned here):
- **One element type for every editor address.** React Router 8 renders each match in a `RenderedRoute` without a key, so two routes whose elements have the **same component type** keep that component mounted when the address moves between them; different types (e.g. a `HomeRoute` wrapping the editor on `/` and a bare editor on `/routines/:id`) remount it. So `/`, `/routines/:routineId` and `*` all use `element={<EditorRoute />}`, and the session switch lives inside `EditorRoute`.
- `EditorRoute`: reads the session from `SessionContext`. `loading` → `<main aria-busy="true">` with `routines.editor.loading`; `out` → `<LoginPage search={search} onSessionChange={refresh} />`; `in` and `unknown` → the editor (unknown: the editor's own load-error or login-required state speaks). `routineId` comes from `useDecodedParam('routineId')` (undefined on `/`, `*` and malformed addresses, which then act as `/`).
- Editor key: `key = (location.state as EditorLocationState | null)?.editorSession ?? location.key`; renders `<RoutineEditorPage key={key} … onAddress={(a) => navigate(a, { replace: true, state: { editorSession: key } })} />`. The editor calls `onAddress` where it called `showAddress` (stored draft → `editorAddress`, child change → `newRoutineAddress`), only when the address differs from the current one. A navigation from outside (menu, link, Back) has no `editorSession`, so it gets a fresh key and a fresh editor.
- `/routines/new` → `<Navigate to={'/' + search} replace />` (keeps `?child=`).
- Offline start: `/` is the PWA `start_url`. When the editor cannot load the children (`status: 'error'`), its `routines.editor.loadError` alert is followed by a link to `/saved` (`nav.saved`), as the old home page offered (S-25, OFF-01).
- Replace, not push (spec 6.4): Back after cards goes to the page **before** the type screen. Record this in the PR (spec also says "Back goes to `/`"; replace makes that true only when the parent came from `/`).

- [ ] **Step 1: Write the failing e2e** `type-screen.spec.ts` (phone and desktop projects both run it):
  - `logged out, / shows the login`: `fakeApi(page, { session: 'out' })`, `goto('/')` → heading `auth.login.title` visible; no textbox `routines.editor.text`.
  - `offline on /: the saved PDFs are one tap away`: `fakeApi(page)` plus `page.route('**/v1/**', r => r.abort())` → alert `routines.editor.loadError` and a link `nav.saved` with `href="/saved"`.
  - `logged in, / shows the text box for the first child`: `goto('/')` → textbox named `routines.editor.text` visible; `expect(page).toHaveURL('/')`.
  - `/routines/new?child=<CHILD_ID> lands on /?child=<CHILD_ID>`.
  - `making cards names the routine; reload reopens it; Back leaves`: `goto('/login')` (logged-in login page), then client-side to `/` via the menu's `nav.newRoutine`; type `opstaan, tanden poetsen`, press `routines.editor.submit` → URL matches `/routines/<id>?child=<CHILD_ID>` and the steps list shows; **no remount:** the fake counts `GET` requests for the routine and its versions (new counter `calls.routineReads`, incremented in the fake's routine/versions GET handlers) and it is `0` after the cards show (a remounted editor would call `openRoutine`); `page.reload()` → the same steps, and `calls.routineReads >= 1`; `page.goBack()` → URL path is `/login`.
  - `New routine from a routine: empty text box, no reload`: after cards exist, set `window.__marker = 1`, open ☰ → `nav.newRoutine` → URL `/`, textbox empty, no step list, `window.__marker === 1`.
  - axe (WCAG tags above) on `/` logged in.
- [ ] **Step 2:** `npx playwright test e2e/type-screen.spec.ts --project=chromium-desktop` → FAIL (`/` shows the old link list).
- [ ] **Step 3:** Implement the routes, `EditorRoute`, `onAddress`, `newRoutineAddress`, links, `TopBar` `<Link>` items (`DropdownMenuItem asChild`), `fakeApi` `session` option. Delete `showAddress` and its test; replace its unit cases with `App.test.tsx` cases: `/` while loading renders `aria-busy`; `/routines/new?child=c1` renders no editor (redirect); `nav.newRoutine` entry `href="/"`.
- [ ] **Step 4:** `pnpm --filter @picto/web test` → PASS; `npx playwright test` (all specs, all 4 projects) → PASS apart from the known webkit-phone case.
- [ ] **Step 5: Commit** `feat(web): / opens the routine editor when logged in; addresses through the router`.

---

### Task 3: The type screen view

(Deferred again from story 1: the camelCase inline-style guard (`marginLeft`…) in `logical-classes.ts`. The type screen uses no inline styles; it stays in the ledger for story 3.)

**Files:**
- Create (shadcn, converted to logical utilities and tokens): `apps/web/src/components/ui/textarea.tsx`, `input.tsx`, `label.tsx` (`npx shadcn add textarea input label`; afterwards remove any npm `cn` the CLI adds back — the alias is `@/lib/cn`, ledger story 1).
- Create: `apps/web/src/features/routines/TypeScreen.tsx`, `TypeScreen.test.tsx`
- Create: `apps/web/src/features/children/ChildPicker.tsx`, `ChildPicker.test.tsx`
- Modify: `apps/web/src/features/routines/RoutineEditorPage.tsx` (`RoutineEditorView` renders `<TypeScreen>` instead of its old `<form>`; the rest below unchanged)
- Modify: `packages/i18n/messages/nl.json`, `en.json` (+ `_meta.review`)

**Interfaces:**
- Consumes: `EditorState` (`ready` branch: `children`, `childId`, `busy`, `error`, `draft`), Task 1 `rememberChild`.
- Produces:
  - `TypeScreen(props: { children: readonly Child[]; childId: string; busy: boolean; error?: DraftError; onSubmit: (childId: string, text: string) => void; onChildChange: (childId: string) => void; onAddChild: () => void; consent?: ReactNode })` — `consent` is the slot Task 4 fills (rendered between the picker and the heading).
  - `ChildPicker(props: { children: readonly Child[]; childId: string; disabled?: boolean; onChange: (childId: string) => void; onAddChild: () => void })` — a `DropdownMenu` whose trigger is a pill button named by `type.forChild` ("Voor: {nickname}"), with a `DropdownMenuRadioGroup` of the children and, after a separator, a `DropdownMenuItem` `type.addChild`.

Strings (exact; nl / en):
- new `type.forChild`: `Voor: {nickname}` / `For: {nickname}`
- new `type.addChild`: `Kind toevoegen` / `Add child`
- new `type.heading`: `Wat staat er op het programma voor {nickname}?` / `What's on the plan for {nickname}?`
- changed `routines.editor.submit`: `Kaartjes maken` / `Make cards`
- changed `routines.editor.busy`: `De kaartjes worden gemaakt…` / `Making cards…`
- kept: `routines.editor.text` (textarea label, visually hidden: the heading says it), `routines.editor.textHint`, the draft error keys.

Behaviour:
- Layout: one centred column, `max-w-xl`, on `bg-page`; the form sits on a `bg-surface rounded-xl` panel. Textarea at least 8 rows, `text-lg`, `border-line-strong`, `maxLength={4000}`, `required`.
- The `<h1>` is `type.heading` with the selected nickname in `<bdi>`; `DocumentTitle` stays `documentTitle.routineEditor`.
- Busy: textarea `readOnly` (text stays visible), form `aria-busy="true"`, one `role="status"` line with `routines.editor.busy` (no spinner over the text, no progress bar), submit keeps `aria-disabled` and focus; a submit while busy does nothing.
- Choosing a child calls `rememberChild` and `onChildChange`; submitting calls `rememberChild` and `onSubmit`.
- Draft error: `role="alert"` under the textarea, `DRAFT_ERROR_MESSAGES` as today; for `consent-required` the alert no longer links away (Task 4 shows the consent inline).

- [ ] **Step 1: Write the failing tests** (`renderToStaticMarkup` + `createIntl`, as the other view tests):
  - `TypeScreen` with Lukas selected: contains `<h1>` with `Wat staat er op het programma voor <bdi>Lukas</bdi>?`; a textarea with `name="text"`, `maxlength="4000"`; the button text `Kaartjes maken`; no `voice.record` text.
  - busy: textarea has `readonly`, form `aria-busy="true"`, exactly one `role="status"` containing `De kaartjes worden gemaakt…`, button `aria-disabled="true"`.
  - error `parse-failed`: `role="alert"` with `routines.error.parseFailed`; error `consent-required`: alert text present and no `href="/children/` link.
  - `ChildPicker` trigger text `Voor: <bdi>Lukas</bdi>` and `aria-haspopup="menu"`; disabled while busy.
  - e2e additions to `type-screen.spec.ts`: keyboard opens the picker (Enter), arrows reach `Mila` (add a second child to the fake for this test via a new `fakeApi` option `children?: Child[]`), Enter picks it, heading now names Mila, and after a reload Mila is still selected (stored ID); pressing the submit twice during a held draft (`editGate`-style gate on the draft route) sends one draft (`calls.drafts === 1`); axe with the picker open.
- [ ] **Step 2:** `pnpm --filter @picto/web test TypeScreen ChildPicker` → FAIL.
- [ ] **Step 3:** Implement; update the changed strings and `_meta.review`; update e2e that asserted the old `routines.editor.title` heading or old submit text by value.
- [ ] **Step 4:** unit + `npx playwright test e2e/type-screen.spec.ts e2e/routine-editor.spec.ts` (all 4 projects) → PASS; the guard test passes on the new ui files.
- [ ] **Step 5: Commit** `feat(web): the type screen (For whom, text box, Make cards, making state)`.

---

### Task 4: First time: add a child and give consent without leaving the screen

**Files:**
- Create: `apps/web/src/features/children/ConsentBlock.tsx` (the consent wording, checkbox, error and submit, extracted from `ChildStartPage`'s `ConsentForm`; same keys, same `giveConsent` call, same `consentWordingLocale`)
- Modify: `apps/web/src/features/children/ChildStartPage.tsx` (its `ConsentForm` renders `ConsentBlock`; markup and look of that page unchanged — its tests must pass untouched)
- Create: `apps/web/src/features/children/InlineAddChild.tsx`, `InlineAddChild.test.tsx`
- Modify: `TypeScreen.tsx`, `RoutineEditorPage.tsx` (`no-children` state shows the type screen with the inline add child; `consent` slot)
- Modify: `apps/web/e2e/fake-api.ts` (`children?: Child[]` from Task 3; `POST /v1/children` creates one with `consent.given: false`; `POST /v1/children/:id/consent` marks it given; the draft route answers with the status `createDraft` maps to `consent-required` while consent is not given)
- Modify: `packages/i18n/messages/{nl,en}.json`

**Interfaces:**
- Consumes: `createChild`, `giveConsent`, `consentWordingLocale`, `NICKNAME_MAX_LENGTH`, `AGE_BANDS`, `AGE_BAND_MESSAGES`; Task 3 `TypeScreen` `consent` slot and `onAddChild`; Task 1 `rememberChild`.
- Produces:
  - `ConsentBlock(props: { child: Child; error?: 'failed' | 'outdated'; busy?: boolean; onConsent: () => void })`
  - `InlineAddChild(props: { onAdded: (child: Child) => void; onCancel?: () => void; fetchImpl?: typeof fetch })` — nickname (`children.add.nicknameLabel`, hint, `maxLength` none in markup so the length error can show), age band as a native `<select>` styled with tokens (`children.add.ageBandLabel`, `children.add.ageBandNone`, `AGE_BAND_MESSAGES`), submit `type.addChild.save`, cancel shown only when `onCancel` is given.
  - `EditorState` gains nothing: the editor page adds a child to `state.children` and selects it (`ready` with the new child; from `no-children` it becomes `ready`).

Strings (exact; nl / en):
- new `type.headingNoChild`: `Voor wie maak je een routine?` / `Who is the routine for?`
- new `type.addChild.save`: `Toevoegen` / `Add`
- new `type.addChild.cancel`: `Annuleren` / `Cancel`
- new `type.addChild.error`: `Dat lukte niet. Probeer het opnieuw.` / `That did not work. Please try again.`
- new `type.addChild.tooLong`: `Een bijnaam heeft hoogstens {max} tekens.` / `A nickname has at most {max} characters.`
- reused: all `children.consent.*` keys (same wording as `/children/:id/start`).

Behaviour:
- No children: heading `type.headingNoChild`, the `InlineAddChild` form (no cancel), no textarea yet.
- With children, "Kind toevoegen" in the picker swaps the picker for `InlineAddChild` (with cancel, focus to the nickname field); the textarea and its text stay.
- After a child is added: it is selected and remembered; because a new child has no consent, `ConsentBlock` shows in the `consent` slot right away and "Make cards" is `aria-disabled` until consent is given. Focus moves to the `ConsentBlock` container (`tabIndex={-1}`), so a screen reader reads the wording next.
- Selecting an existing child without consent shows the same `ConsentBlock`.
- A `consent-required` draft error (consent withdrawn elsewhere) also shows the `ConsentBlock`; after consent the parent presses "Make cards" again (no automatic resubmit).
- Errors stay inline; the typed nickname and routine text stay.

- [ ] **Step 1: Write the failing tests:**
  - `InlineAddChild.test.tsx`: renders the nickname label, the age band select with 8 options (none + 7 bands), the save button; with `onCancel` a cancel button, without none.
  - `TypeScreen.test.tsx`: with a selected child whose `consent.given` is false, markup contains `children.consent.body` with the nickname in `<bdi>`, the checkbox, and the submit button `aria-disabled="true"`.
  - `ChildStartPage` tests unchanged and passing.
  - e2e `type-screen.spec.ts` `first time: add Lukas, consent, make cards` with `fakeApi(page, { children: [] })`: heading `type.headingNoChild`; fill nickname `Lukas`, choose age band `3-5`, `type.addChild.save` → heading `type.heading` with Lukas, consent text visible, submit `aria-disabled`; tick `children.consent.checkbox`, `children.consent.submit` → consent block gone; type text, `routines.editor.submit` → steps show; the URL never left `/` until the routine is stored. axe at the consent step.
  - e2e `add child errors stay inline`: a 41-character nickname → `type.addChild.tooLong` alert, nickname still in the field; a `500` on `POST /v1/children` → `type.addChild.error`; consent answering `409` → `children.consent.outdated`.
- [ ] **Step 2:** run them → FAIL.
- [ ] **Step 3:** Implement `ConsentBlock` (extract, then reuse), `InlineAddChild`, the editor wiring and the fake routes.
- [ ] **Step 4:** unit + `npx playwright test e2e/type-screen.spec.ts e2e/child-start.spec.ts` (or the existing consent spec; find it with `grep -l consent e2e`) → PASS on all 4 projects.
- [ ] **Step 5: Commit** `feat(web): add a child and give consent inline on the type screen`.

---

### Task 5: Reduced motion, core-flow check at both sizes, docs

**Files:**
- Modify: `apps/web/src/components/ui/dropdown-menu.tsx` (`motion-reduce:animate-none` on content and sub-content)
- Modify: `apps/web/e2e/type-screen.spec.ts`
- Modify: `docs/backlog.md` (W-02 status), `docs/superpowers/specs/2026-11-28-web-redesign-design.md` only if a ruling in this plan changed what it says (Back after replace; voice button deferred)

- [ ] **Step 1: Write the failing e2e** `reduced motion: menus open without animation`: `page.emulateMedia({ reducedMotion: 'reduce' })`, open ☰ and the child picker; for each open menu `el.getAnimations({ subtree: true }).length === 0`.
- [ ] **Step 2:** run → FAIL (tw-animate fade/zoom run).
- [ ] **Step 3:** add the utilities.
- [ ] **Step 4:** full suite: `pnpm lint && pnpm typecheck && pnpm --filter @picto/web test` and `npx playwright test` (4 projects) → PASS apart from the known webkit-phone case. `pnpm --filter @picto/web build` and note JS/CSS sizes against story 1 (JS ≈ 540 kB / 163 kB gzip).
- [ ] **Step 5: Commit** `feat(web): respect reduced motion in menus; docs for story 2`.

---

### After the tasks (controller)

- Screenshots of `/` (no child, consent, typing, making cards) at 390×844 and 1280×800 in the PR.
- PR against `story/105-web-foundation` (retarget to `main` once #106 is merged), body in `~/picto-routines-qa-bench/`. Johan merges.
