# Web redesign story 3: the cards — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After "Kaartjes maken" the parent sees calm step cards: a closed card is one tap target (picto, label, time, handle); tapping it opens it in place with other pictos, "Meer…", rename, up/down, time, remove and "Meer opties"; an unsure step shows its 3 candidates as large picto buttons; cards reorder with Up/Down or by dragging the handle on mouse and touch.

**Architecture:** `StepList` is rewritten as a list of `StepCard`s on the shadcn kit; which card is open lives in `EditorState` (`openStepId`), next to `editing` and `picker`. The open card's "other pictos" come from the existing picker search (`fetchPicker` with the step label). Every change still goes through the existing `onEdit(StepEdit)` path, so saving, versions, conflicts and focus-after-edit stay as they are. The top bar shows the child, the routine title and the save state while a routine is on screen.

**Tech Stack:** React 19, Tailwind v4 + shadcn/ui (Radix), lucide-react, react-intl, Vitest, Playwright + axe.

**Spec:** `docs/superpowers/specs/2026-11-28-web-redesign-design.md` (5.5, 6.1 phone step 3, 6.2, 6.3, 6.5, 6.6 story 3). Builds on story 2 (PR #108, branch `story/107-type-screen`).

## Global Constraints

- Every user-facing string goes through ICU MessageFormat in `packages/i18n/messages/{nl,en}.json`, with `_meta.review` `"draft-llm"` for each new or changed key. No hard-coded UI text; no therapy, treatment or medical claims (PRV-07). Labels and nicknames always inside `<bdi>`.
- Logical CSS and logical Tailwind utilities only; `src/styles/logical-classes.test.ts` must pass (I18N-04).
- WCAG 2.2 AA; axe (`wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa`) on every changed state. Touch targets ≥ 48 px (`min-h-12` / `size-12`). Every drag has a single-pointer alternative (WCAG 2.5.7): Up/Down.
- Tokens only: `bg-page`, `bg-surface`, `text-ink`, `text-muted` (surface only), `border-line`, `border-line-strong`, `bg-accent text-accent-ink`, `bg-accent-soft`, `bg-unsure-soft text-unsure-ink`, `text-danger`. Cards `rounded-xl` on `bg-surface` with `border-line`; buttons and choices `rounded-full`. Shadows only on raised surfaces (menu, dialog).
- Pictos are shown on white with a thin line, never tinted or recoloured (CLAUDE.md §10). Closed-card picto about 3.5 rem (`size-14`).
- Motion short and subtle (card opening ≤ 150 ms); none under `prefers-reduced-motion` (`motion-reduce:` utilities).
- **No routine content in logs (CLAUDE.md §9).** The API logger is off (`apps/api/src/app.ts`), but the staging nginx (`infra/docker/web-entrypoint.sh`) keeps the default access log, which records the query string. The open card sends the step label as `GET /v1/symbols/picker?q=…`, so Task 3 makes nginx log the path without the query string.
- No API, schema or edit-op changes (spec §2 non-goals). Every change is an existing `StepEdit` through `onEdit`.
- Keep as they are: every `*-api.ts`, `patch-flow.ts`, `export-flow.ts`, `preview-state.ts`, `PreviewPanel.tsx`, `LayoutPicker.tsx`, `ExportPanel.tsx` (story 4 redoes the print side). `InstructionPanel.tsx`, `SymbolPicker.tsx` and `PhotoPicker.tsx` keep their logic; only their look changes (Task 5).
- Commands: `pnpm lint`, `pnpm typecheck`, `pnpm --filter @picto/web test`, from `apps/web`: `npx playwright test <spec>` (chromium/webkit × phone/desktop). After a menu or card closes, wait for it to unmount (`toHaveCount(0)`) before reopening (story 2 race). Known local flake: `routine-edit.spec.ts:326` (done box) on webkit-phone only — this story rewrites that test; it must pass afterwards.

## Review Focus

1. **An edit while a card is open** (rename, time, swap, move): the same card stays open after the save and focus lands where the existing `focusAfter` puts it (the card header for rename, time and swap; the Up/Down button for a move); **removing** the open card closes it and focus goes to the card that took its place, or the one before it (existing `focusAfter`). → Task 1 unit tests, Task 2 e2e.
2. **The other-pictos search fails, is slow, or returns only the current picto**: the open card still works (rename, move, "Meer…"), shows no stale pictos from a previously opened card, and never shows the current picto as an alternative. → Task 3 tests.
3. **Escape** in the open card (also inside the rename or time field) closes the card, drops unsaved field text, and returns focus to the card's button; **Done** does the same. → Task 2 e2e.
4. **A drag that ends outside the list, on the same place, or is cancelled** sends no edit; on touch the handle drags instead of scrolling, and the rest of the card still scrolls the page. → Task 4 e2e.
5. **While an edit is saving** every edit control is `aria-disabled` and does nothing, but cards can still be opened and closed. → Task 2 tests.

---

### Task 0 (controller): issue, branch

- [ ] Issue "Web redesign story 3: the cards" with one acceptance line per task, epic E11 / W-03.
- [ ] Branch `story/<issue>-cards` from `story/107-type-screen` in `~/picto-wr2` (or from `main` once #108 is merged); commit this plan.

---

### Task 1: Which card is open (editor state)

**Files:**
- Modify: `apps/web/src/features/routines/editor-state.ts`, `editor-state.test.ts`
- Modify: `apps/web/src/features/routines/RoutineEditorPage.tsx` (handlers)

**Interfaces:**
- Produces:
  - `EditorState` `ready` gains `openStepId?: string`.
  - `openCard(state: EditorState, stepId: string): EditorState` — sets `openStepId`; a no-op when not `ready`, no draft, or the step does not exist.
  - `closeCard(state: EditorState): EditorState` — clears `openStepId`, sets `focus: { stepId, control: 'step' }` for the closed card.
  - The label and time fields are always visible in the open card (spec 6.2), so `FieldEditing`, `editing`, `startEditing`, `stopEditing` and `onStartEditing`/`onStopEditing` go (Task 2 removes their last users; Task 1 removes the state and reducers and keeps the build green by leaving `StepList`'s calls to Task 2 — if that is not possible, Task 1 keeps them and Task 2 deletes them).
  - After a saved edit (`saveArrived`): `openStepId` is kept when that step still exists and cleared when it was removed. Focus stays as the existing `focusAfter` sets it (unchanged).
  - A new draft (`draftArrived`, `startDraft`) and a child change clear `openStepId`.
  - `StepActions` gains `onOpenCard: (stepId: string) => void` and `onCloseCard: () => void`; the page wires them to the reducers.

- [ ] **Step 1: Write the failing tests** in `editor-state.test.ts`: `openCard` sets it; unknown step → unchanged; `closeCard` sets focus `{stepId, control:'step'}`; a saved `rename` of the open step keeps `openStepId`; a saved `remove` of the open step clears `openStepId`; a saved `remove` of another step keeps it; `draftArrived` clears it.
- [ ] **Step 2:** `pnpm --filter @picto/web test editor-state` → FAIL.
- [ ] **Step 3:** Implement; wire `onOpenCard`/`onCloseCard` in `RoutineEditorPage`.
- [ ] **Step 4:** Same command → PASS; full web unit suite PASS.
- [ ] **Step 5: Commit** `feat(web): track the open step card in the editor state`.

---

### Task 2: Closed and open step cards

**Files:**
- Create: `apps/web/src/features/routines/StepCard.tsx`, `StepCard.test.tsx`
- Modify: `apps/web/src/features/routines/StepList.tsx` (renders `StepCard`s; keeps the save status, error, title-flag and "Stap toevoegen"; the old `.step-*` markup and the HTML5 drag go — Task 4 adds the new drag)
- Modify: `apps/web/src/features/routines/routine-editor.css` (remove rules nothing uses)
- Modify: `packages/i18n/messages/{nl,en}.json`
- Delete: the HTML5 "reorder by drag and drop" test in `e2e/routine-edit.spec.ts` (~line 259; Task 4 adds the pointer drag test)
- Modify e2e that drive step tools: `routine-edit.spec.ts`, `routine-editor.spec.ts`, `routine-photo.spec.ts`, `routine-instruction.spec.ts`, `routine-library.spec.ts`, `type-screen.spec.ts` (open the card first via a shared helper `openCard(page, label)` in a new `e2e/cards.ts`)

**Interfaces:**
- Consumes: Task 1 `openStepId`, `onOpenCard`, `onCloseCard`; existing `StepActions`, `FocusTarget`, `StepEdit`.
- Produces: `StepCard(props: { draft: Draft; step: DraftStep; index: number; last: number; open: boolean; saving: boolean; focus?: FocusTarget; actions: StepActions; alternatives?: ReactNode; handle?: ReactNode })` — `alternatives` is the slot Task 3 fills, `handle` the slot Task 4 fills.

Behaviour (spec 6.2):
- **Closed:** one `<button>` filling the card (`min-h-12`, `rounded-xl`, `bg-surface border-line`) with the picto (`size-14`, white, thin line), the label, the time if set (`formatStepTime`), and a chevron. Accessible name: `cards.open` = label + "wijzigen". `aria-expanded="false"`. The drag handle sits **beside** the button (never inside it). A flagged step shows a small amber line under the button (`text-unsure-ink`, `routines.steps.flagged`). Unsure steps: see Task 3.
- **Open (one at a time):** the same card grows in place. The card's button stays as the header of the open card (disclosure pattern: `aria-expanded="true"`, `aria-controls` the panel) and keeps focus; Tab moves into the panel. Pressing the header again closes the card. Panel contents in this order: the current picto highlighted (`ring-2 ring-accent`, name `cards.current`), the `alternatives` slot, "Meer…" (`cards.more`, opens `onOpenPicker({kind:'swap'})`), the label field with Save (existing `rename`; always visible, **no autofocus**), Up and Down, the time field with Save and Clear (existing `set-time`; always visible, no autofocus), Remove (`variant="danger"`, ghost style), a collapsible "Meer opties" (`cards.moreOptions`, Radix Collapsible, closed by default) holding own photo (`onOpenPicker({kind:'photo'})`), done box and location copy (existing checkboxes, 48 px label targets), then "Klaar" (`cards.done`, secondary pill).
- Closing: "Klaar", Escape anywhere inside the open card, or opening another card. Focus returns to the card's button (Task 1 focus). Unsaved field text is dropped.
- While saving: edit controls `aria-disabled` and inert; open/close still work.
- Reduced motion: the opening transition is `motion-reduce:transition-none`.

Strings (exact; nl / en):
- `cards.open`: `{label} wijzigen` / `Change {label}`
- `cards.current`: `Huidige prent` / `Current picture`
- `cards.more`: `Meer…` / `More…`
- `cards.moreOptions`: `Meer opties` / `More options`
- `cards.done`: `Klaar` / `Done`
- reused: `routines.steps.labelField`, `timeField`, `save`, `clearTime`, `moveUp`, `moveDown`, `remove`, `usePhoto`, `doneBox`, `locationCopy`, `flagged`, `add`, `saving`, `saved`.

- [ ] **Step 1: Write the failing tests:**
  - `StepCard.test.tsx` (static markup): closed → one button named `Opstaan wijzigen` with `aria-expanded="false"`, no rename input; flagged → the flagged line; open → `aria-expanded="true"`, the label input with value `Opstaan`, Up `aria-disabled` on index 0, Down `aria-disabled` on the last, Remove `aria-disabled` when it is the only step, a "Meer opties" trigger with `aria-expanded="false"`; saving → every edit control `aria-disabled="true"` and the Klaar button not disabled.
  - e2e (new `e2e/cards.spec.ts`, all 4 projects): open the second card → it shows the label field; rename to `Wakker worden` + Enter → saved, card still open, focus on the card header (`focusAfter` → `'step'`); Up on the open card → it moves, stays open, focus on its Up button; press Escape → card closed, focus on its button; open card 1 then card 2 → only card 2 open; Remove the open middle card → it closes and focus is on the card that took its place; remove the open last card → focus on the card before it; axe with a card open and with "Meer opties" open.
- [ ] **Step 2:** run them → FAIL.
- [ ] **Step 3:** Implement `StepCard`, rewrite `StepList`, add the strings, update the e2e helpers and every spec that used the old tools (`openCard` first; tools are now inside the open card).
- [ ] **Step 4:** unit + full e2e (all 4 projects) → PASS. The rewritten done-box test must pass on webkit-phone too.
- [ ] **Step 5: Commit** `feat(web): step cards that open in place`.

---

### Task 3: Other pictos in the open card, and the unsure card

**Files:**
- Create: `apps/web/src/features/routines/alternatives.ts`, `alternatives.test.ts`
- Create: `apps/web/src/features/routines/PictoChoices.tsx` (the row of large picto buttons, used by both)
- Modify: `StepCard.tsx`, `StepList.tsx`, `RoutineEditorPage.tsx` (fetch for the open card), i18n files
- Modify: `apps/web/e2e/fake-api.ts` (the picker route answers `q=` with results for the test; reuse its `pickerQueries` log)
- Modify: `infra/docker/web-entrypoint.sh`: a `log_format picto_noquery` that logs `$request_method $uri $server_protocol` (never `$request`, `$args` or `$request_uri`) and `access_log /dev/stdout picto_noquery;` in the server block; a test in the existing infra tests (find with `grep -rl web-entrypoint infra/src`) or a new `infra/src/web-entrypoint.test.ts` that runs the script's config output and asserts no `$request ` / `$args` / `$request_uri` in any `log_format` and that `access_log` uses `picto_noquery`; add one line to `docs/privacy-requirements.md` (logs: staging nginx logs paths without query strings).

**Interfaces:**
- Consumes: `fetchPicker(locale, { q }, fetchImpl)`, `PickerItem`, `symbolKey`, Task 2 `alternatives` slot.
- Produces:
  - `alternativesFor(step: DraftStep, results: readonly PickerItem[], max = 5): PickerItem[]` — drops the step's current set symbol (same `setId`+`symbolId`), drops duplicates, keeps order, at most `max`.
  - `PictoChoices(props: { legend: ReactNode; choices: { key: string; name: string; imageUrl: string | null }[]; saving: boolean; onChoose: (key: string) => void; tone?: 'plain' | 'unsure' })` — a `<fieldset>` with a visible `<legend>`, each choice a `size-24` button (picto on white + name, accessible name = name).
  - The page fetches `fetchPicker(draft.locale, { q: step.label })` when a card opens (and again when the open step's label changes); keyed by `stepId + label`, so a late answer for another card is ignored. Loading shows nothing in the slot (no spinner); `'failed'` shows nothing; "Meer…" always works.
  - Choosing an alternative sends `{ op: 'swap', stepId, conceptId: item.conceptId, symbol: item.symbol }`.
- **Unsure card** (`step.symbol.kind === 'unresolved'` with 3 candidates): shown **closed and open** as a soft amber card (`bg-unsure-soft`, question in `text-unsure-ink`): `cards.unsure` "Welke is ‘{label}’?" as the legend and the 3 candidates as `PictoChoices` with `tone="unsure"`. One tap sends the existing `swap`; the card then shows as a normal closed card. The unsure card also has its open button (to rename, move, remove).

Strings (exact; nl / en):
- `cards.unsure`: `Welke is ‘{label}’?` / `Which one is ‘{label}’?`
- `cards.alternatives`: `Andere prenten voor {label}` / `Other pictures for {label}`

- [ ] **Step 1: Write the failing tests:**
  - `alternatives.test.ts`: current symbol removed; duplicates removed; 7 results → 5; empty → empty; only the current → empty.
  - `StepCard.test.tsx`: unresolved step closed → legend `Welke is ‘<bdi>Ontbijt</bdi>’?`, 3 buttons named by candidate name, the card has the `bg-unsure-soft` class.
  - e2e `cards.spec.ts`: open a card → `api.pickerQueries` has the label and up to 5 alternative buttons show without the current picto; choose one → a `swap` edit is stored (`api.edits` last op `swap`) and the card stays open with the new current picto; picker answering 500 → no alternatives, "Meer…" opens the dialog; open card A then quickly card B with A's answer held → A's pictos never show in B; unsure step (fake draft with an unresolved step, as `routine-editor.spec.ts` already uses) → 3 large buttons, one tap resolves it; axe on the unsure card.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** unit + `npx playwright test e2e/cards.spec.ts e2e/routine-editor.spec.ts` (all 4 projects) → PASS.
- [ ] **Step 5: Commit** `feat(web): other pictos in the open card; the unsure card`.

---

### Task 4: Drag by the handle, on mouse and touch

**Files:**
- Create: `apps/web/src/features/routines/drag-order.ts`, `drag-order.test.ts`
- Create: `apps/web/src/features/routines/DragHandle.tsx`
- Modify: `StepList.tsx` (passes `handle`), `routine-edit.spec.ts` (the old HTML5 drag test is replaced)

**Interfaces:**
- Produces:
  - `dropIndex(pointerY: number, cardMidpoints: readonly number[], fromIndex: number): number` — the index the dragged card lands on: the count of midpoints above `pointerY`, adjusted for the card's own slot; returns `fromIndex` when it does not move.
  - `DragHandle(props: { label: string; disabled: boolean; onDragTo: (toIndex: number) => void; listRef: RefObject<HTMLOListElement | null>; index: number })` — pointer events only (`pointerdown` + `setPointerCapture`, `pointermove`, `pointerup`, `pointercancel`), `touch-action: none` on the handle only, a `size-12` target with the lucide `GripVertical` icon, `aria-hidden="true"` and `tabIndex={-1}` (keyboard and screen readers use Up/Down). While dragging, the card is lifted (`shadow`, `bg-accent-soft` outline) and a drop line shows at the target; Escape or `pointercancel` cancels.
  - On drop with `toIndex !== index`: `onEdit({ op: 'move', stepId, toIndex })`. Dropped outside the list's box → no edit.

- [ ] **Step 1: Write the failing tests:** `drag-order.test.ts` — midpoints `[50,150,250]`: from 0, y=200 → 1; y=300 → 2; from 2, y=10 → 0; y on its own midpoint → `fromIndex`. e2e (all 4 projects, `page.mouse` down on the handle of card 3, move in 5 steps to above card 1, up) → order `[card3, card1, card2]` and one `move` edit; drop back on the same place → no edit; drag ending far outside the list → no edit; press Escape mid-drag → no edit. On chromium-phone also drive it by touch through CDP (`page.context().newCDPSession(page)`, `Input.dispatchTouchEvent` touchStart/touchMove×5/touchEnd on the handle) and assert the same order; skip the touch case on webkit-phone with the reason "no touch driver in WebKit (S23-7)". `setPointerCapture` is wrapped in try/catch so a failure never breaks the drag.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** unit + `npx playwright test e2e/routine-edit.spec.ts e2e/cards.spec.ts` (all 4) → PASS.
- [ ] **Step 5: Commit** `feat(web): drag cards by the handle with mouse or touch`.

---

### Task 5: Under the cards, the dialogs, and the routine in the top bar

**Files:**
- Modify: `StepList.tsx` ("Stap toevoegen" as a secondary pill with `Plus`; under it a ghost pill `routines.instruction.title` "Aanpassen met een zin" that reveals the `InstructionPanel` in place, closed by default, open while a proposal exists)
- Modify: `InstructionPanel.tsx`, `SymbolPicker.tsx`, `PhotoPicker.tsx` (look only: tokens, kit buttons/inputs, `rounded-xl` dialog panel with a shadow and a `bg-ink/40` backdrop via `::backdrop`, 48 px targets; they stay native `<dialog>` — already modal, Escape-closable and focus-trapped — instead of a shadcn Dialog)
- Modify: `apps/web/src/components/TopBar.tsx`, `apps/web/src/App.tsx` (a `RoutineBarContext`), `RoutineEditorPage.tsx`
- Modify: `StepList.tsx` (its title, `titleFlagged` and save-status lines move to the top bar)

**Interfaces:**
- Produces:
  - `interface RoutineBarInfo { nickname: string; title: string; titleFlagged: boolean; save: 'idle' | 'saving' | 'saved' }`
  - `RoutineBarContext` (App.tsx) with `setRoutineBar(info: RoutineBarInfo | undefined): void`; `RoutineEditorPage` sets it while a draft is on screen and clears it on unmount.
  - `TopBar` shows, at the start: `<bdi>nickname</bdi> · <bdi>title</bdi>` (one line, truncated with `truncate`), under it a small `role="status"` line: `routines.steps.saving` while saving, `topbar.saved` "Opgeslagen" / "Saved" after a save, nothing when idle; `routines.steps.titleFlagged` as a small amber line when flagged. The title is **not editable**: there is no title edit op and this project changes no API (record in the PR).
- Strings: new `topbar.saved`: `Bewaard` / `Saved` (the app says "bewaren" everywhere; no version number in the bar — the version stays visible in the history screen). Saving reuses `routines.steps.saving`.
- Modify the e2e that read the save status inside the steps region: `routine-editor.spec.ts`, `routine-edit.spec.ts`, `routine-layout.spec.ts` (read it from the banner), and `RoutineEditorPage.test.tsx`.

- [ ] **Step 1: Write the failing tests:** `TopBar.test.tsx`: with info → `Lukas` and `Morgenroutine` in `<bdi>`, status text per `save` value, the flag line only when flagged; `StepList` markup has no `role="status"` any more (one status line, in the bar). e2e: after making cards the bar shows `Lukas · <title>`; an edit shows "Bezig met bewaren..." then "Bewaard" in the bar; "Aanpassen met een zin" is closed by default and opens the instruction panel (the existing `routine-instruction.spec.ts` flow passes after opening it); the symbol picker dialog opened from "Meer…" passes axe; leaving the editor (☰ → Kinderen) clears the bar.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** unit + full e2e (all 4) → PASS.
- [ ] **Step 5: Commit** `feat(web): add step and change by sentence under the cards; dialogs restyled; routine in the top bar`.

---

### Task 6: Core flow at both sizes, docs

**Files:**
- Modify: `apps/web/e2e/cards.spec.ts`, `docs/backlog.md` (W-03 status and checkbox), the spec only where a ruling changed it (title not editable; dialogs stay native)

- [ ] **Step 1: Write the e2e** `core flow: type, make cards, fix an unsure step, rename, reorder, add` on all 4 projects, with axe after each stage, plus `reduced motion: opening a card runs no animation` (`emulateMedia({ reducedMotion: 'reduce' })`, `getAnimations({subtree:true}).length === 0` and no running transition on the open card).
- [ ] **Step 2:** run → FAIL only where the behaviour is missing; fix in the owning component.
- [ ] **Step 3:** full suite: `pnpm lint && pnpm typecheck && pnpm --filter @picto/web test`, `npx playwright test` (4 projects). Bundle: `pnpm turbo run build --filter=@picto/web...` (never a bare `vite build`: a clean checkout without `packages/i18n/dist` under-reports), sizes against story 2 (822 kB / 240 kB gzip).
- [ ] **Step 4: Commit** `test(web): core card flow at both sizes; docs for story 3`.

---

### After the tasks (controller)

- Screenshots (closed list, open card, "Meer opties", unsure card, drag in progress) at 390×844 and 1280×800 in the PR, from a temp copy of an e2e test.
- PR against `main` (after #108 merges; else against `story/107-type-screen`). Johan merges.
- Not in this story (spec 6.1, story 4): the sticky "Print" button and the side-by-side print pane.
