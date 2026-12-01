# Web app redesign: sleek, simple, modern

- Date: 28 Nov 2026
- Owner: Johan (decisions below are his unless marked **Claude's call**)
- Status: approved by Johan, 28 Nov 2026 11:00 CET (including Claude's calls)
- Mockups: `.superpowers/brainstorm/` (local, not committed): `core-flow.html`, `visual-style.html` (B chosen), `desktop-layout.html` (A chosen), `card-interaction.html` (A chosen)

## 1. Intent and why

Parents must be able to use the app **at home, on their own, without help**. Today it works end to end but looks like a developer build: the home page is a list of six links, pages share three small CSS files, and the routine editor stacks every panel on one long page. The goal is an interface that feels finished: sleek, simple and modern. It should also feel calm, because the users are parents of autistic children and the pictos on the cards should be the most colourful thing on screen.

**Core first.** The core flow is what has to be right: type (or say) a routine, check and fix the cards, print. Everything else (children, saved routines, history, settings, account, credits) keeps working and gets the new look, but is not redesigned in this project.

## 2. Goals, non-goals, anti-goals

Goals:
- After logging in, the app opens straight on "type your routine".
- A parent can make, fix and print a routine on a phone or a laptop without instructions.
- One consistent, modern look across every screen.

Non-goals (this project):
- Redesigning children, saved routines, history, settings, account and credits screens. They are converted to the new components with the same content and flow.
- Parents bringing their own model or API key (OpenAI, Anthropic, Google, Grok, a local LLM). **Separate project after this one**, starting from open question Q5 (legal review needed). This design only leaves room for an "AI model" entry in the settings menu; nothing is built for it.
- Dark mode, onboarding tour, marketing pages.
- Changing the API, the routine schema, the LLM harness or the renderer.

Anti-goals (would make it a failure even if it works):
- A busy or flashy interface that competes with the pictos.
- Any step of the core flow that needs help to discover.
- Losing accessibility (WCAG 2.2 AA), the 48 px touch targets, or the ability to switch to right-to-left later.
- Any outside network call from the web app (fonts, icons or scripts from a CDN).

## 3. Constraints (from CLAUDE.md and the repo)

- **Text:** every user-facing string goes through ICU MessageFormat in `packages/i18n`, in both `nl.json` and `en.json`, with a provenance entry (today `"draft-llm"`) for each new key. No hard-coded UI text, and no therapy, treatment or medical claims (PRV-07).
- **Direction:** logical CSS only (no left/right), so RTL stays possible (I18N-04).
- **Accessibility:** WCAG 2.2 AA; axe runs in the Playwright suite. Touch targets at least 48 px (3 rem). Every drag action needs a single-pointer alternative (WCAG 2.5.7).
- **Platform:** PWA, React 19 with TypeScript strict and `noUncheckedIndexedAccess` (PLT-01, PLT-02). Phone first for capture, desktop first for layout and print (PLT-03).
- **Privacy:** no routine content, labels, nicknames or photos in logs or analytics (section 9). The new UI adds no telemetry.
- **Tests:** unit tests (Vitest) sit next to each screen. 10 Playwright suites (`apps/web/e2e/`) cover the flows and must stay green after updating. They mostly use role, label and text selectors (164) and a few CSS class selectors (27) that will need updating.
- **Process:** one story per branch and PR (`story/<issue>-<slug>`); Johan merges.

## 4. Approaches considered

1. **Own design tokens plus about 8 own components, no new libraries.** Fits the repo as it is (plain CSS, logical properties, style tests) with no lock-in. Cons: the menu, the card that opens in place and drag on touch are written by hand. Claude recommended this one.
2. **Option 1 plus React Aria for the hard widgets** (menu, accessible drag and drop, dialogs). Strong accessibility, but a sizeable dependency for a few widgets, and its built-in announcements carry their own translations next to ICU.
3. **Full rewrite with Tailwind CSS and shadcn/ui** (Radix primitives). Fastest route to a polished modern look and a large, familiar component set. Cons: every screen is rewritten; the kit's components use left/right in places and must be converted to logical utilities; the existing CSS style tests are replaced.

**Chosen: 3, by Johan.** The rewrite covers the views. The logic modules stay (section 6).

## 5. What Johan decided

1. **Login once, then straight to typing (option B).** A new parent logs in by email link (existing magic-link and passkey flow). From then on, `/` opens on the type screen. Logged out, `/` shows the login.
2. **"For whom?"** sits just above the text box, set to the last used child. The first time, with no child yet, it shows an inline "+ add child" (nickname only, optional age band, as today; no other child fields, DM-04).
   - **Consent (Claude's call):** the API refuses a draft until consent is given for that child (PRV-02, today on `/children/:id/start`). Right after the nickname, the same consent text and checkbox show inline on the type screen, with the same wording and API call. The parent never leaves the screen.
   - **Last used child (Claude's call):** only the child ID is stored on the device (`localStorage`), with no nickname or content. A `?child=` link wins over the stored value. If the stored child no longer exists, the first child is used. No API change.
3. **Look: "Clean white".** White surfaces on a very light grey page, lots of space, one calm teal accent, pill-shaped buttons and choices, a modern sans. Pictos stay the strongest colour on screen.
4. **Laptop: side by side.** Cards on the start side, the live PDF preview and print controls on the end side. Every change shows in the preview.
5. **Changing a card: opens in place.** Tapping a card unfolds it where it is: a few other pictos, "More…" (opens the full picto search), rename, up and down, time, remove. A step the app was not sure about (unresolved) shows its 3 candidates directly on the card, one tap to pick.
6. **Order of work:** core flow first, the rest later.
7. **Bring-your-own model:** separate project, after this one.

## 6. Design

### 6.1 Screens and flow

**Phone (one column):**
1. *Type.* Top bar, then "For: Lukas ▾", a heading ("What does Lukas's morning look like?" style, ICU with the nickname), a large text box, the microphone button (not shown yet: it waits for the recorder, S-28) and the main button "Make cards".
2. *Making cards.* The text stays visible, with a calm progress state ("Making cards…"). Drafting takes about 10 to 30 s with a local model, so the state has to stay steady: no fake progress bar, and no spinner covering the text.
3. *Cards.* A list of step cards (picto, label, drag handle ⠿). Unsure steps show 3 candidates inline. Under the list: "+ Add step" and a secondary "Change by sentence" (the existing instruction flow). A sticky bottom button "Print" scrolls to, or reveals, the print section.
4. *Print.* Layout as pills (strip, row, cut-out cards, now/next), the preview of the real PDF, "Download PDF". Page size and other options sit behind "Options".

**Laptop (two panes from about 64 rem):** the type screen is a centred single column. After cards exist: cards pane (start side) and print pane (end side), each scrolling on its own, the top bar across both.

**Top bar (every screen):** child and routine name when in a routine, plus a ☰ menu with: new routine, children, saved routines, saved PDFs, settings (privacy, account; later "AI model"), credits, log out.

**Other screens** (children, child start, routine list, history, saved PDFs, privacy, account, credits, login, finish login): same content and behaviour, rebuilt with the new components and shell.

### 6.2 The step card

- **Closed:** picto (about 3.5 rem), label, time if set, drag handle. The whole card is one button that opens it (accessible name: the label plus "change").
- **Open (one card at a time):** the current picto highlighted, 3 to 5 other pictos (from the existing candidate list), "More…" opens the existing picto search (`SymbolPicker`, restyled, as a dialog), a rename field, Up and Down buttons, a time control, and Remove. It closes with Done, Escape, or by opening another card. Focus returns to the card.
  - The open card's other pictos (Claude's call): they come from the picker search on the step's label, because a resolved step has no candidate list. They show with 1 to 5 results.
- **Unsure (unresolved):** a soft amber card ("Which one is 'Ontbijt'?") with 3 candidates as large picto buttons. Picking one resolves it in place.
- **Reorder:** Up and Down are the accessible way to move a step. Drag by the handle is extra, on pointer and touch.
- **The other step features keep working (Claude's call on where they go).** Today's step list also has an own photo per step (S-26, `PhotoPicker`), the done-box toggle, the location-copy toggle and the "flagged" notice.
  - Own photo, done box and location copy sit in the open card under a "More options" row, so the open card stays short on a phone.
  - The flagged notice shows on the closed card, as a small amber line.
- **Routine title and save state (Claude's call).** The routine title shows in the top bar, with its `titleFlagged` warning under it. The live save status is a quiet line in the top bar ("Saved").
  - Built in story 3 (Claude's call): the title is not editable, because there is no title edit op and this project changes no API.
  - Since issue #70 (PR #90): a pencil next to the title opens a field under it; Bewaren stores the title as the next version (`set-title` hand edit), Annuleren or Escape closes it, and focus returns to the pencil. Placement decided by Johan on 30 Nov 2026 ("put it in the top bar"). The bar says "Bewaard" without a version number; the version shows in the history screen.
  - The picto and photo pickers stay native `<dialog>`s, restyled. Picto choice tiles are `rounded-xl`, because a circle would clip the picto. A drop within 64 px above or below the list lands first or last.

### 6.3 Look and feel (design tokens)

Tailwind theme tokens, as CSS variables, so a later dark mode or another palette is a token change:
- **Colours:** page `#f3f5f7`, surface white, text `#111827`, muted `#6b7280`, line `#e5e7eb`, line strong `#858d99` (input borders, at least 3:1 on surface and page), accent teal `#0f766e` (white text on it, meets AA), accent soft `#e6f2f1`, unsure amber soft `#fff8eb` with text `#b45309`, danger `#b42318`. Every text and background pair must meet WCAG AA contrast, checked by axe. Muted text goes only on surface (white, 4.83:1) until Johan decides: on page it is 4.42:1, under AA for normal text.
- **Shape:** cards 0.75–1 rem radius, buttons and choices fully rounded (pills), soft shadows only on raised surfaces (menu, dialog).
- **Type:** Inter (variable), bundled with the app from npm (no CDN), with the system sans as fallback. Base 17 px (`1.0625rem`, as today); large headings, generous line height.
- **Space:** a 4 px scale, generous padding; one primary action per screen.
- **Motion:** short and subtle (card opening); none when the system asks for reduced motion.
- **Pictos:** shown on white with a thin line, never tinted or recoloured (CLAUDE.md section 10).

### 6.4 Technology (Johan chose the approach; the details are **Claude's call**)

- **Tailwind CSS v4** through `@tailwindcss/vite`, theme tokens in one CSS file.
- **shadcn/ui** components copied into `apps/web/src/components/ui/` (code we own, Radix primitives underneath): button, dropdown menu, dialog, textarea, input, select or combobox (child picker), toggle group (layout pills), collapsible (open card), and a few more as needed. `clsx`, `tailwind-merge` and `class-variance-authority` as the kit requires. Icons: `lucide-react`, bundled.
- **Logical utilities only.** Components are converted from `ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `text-left`, `text-right`, `border-l`, `border-r`, `rounded-l`, `rounded-r` and similar to their logical forms (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `text-start`, `text-end`, `border-s`, `border-e`, `rounded-s`, `rounded-e`). A unit test scans `apps/web/src` and fails on any physical class, replacing today's CSS style tests. The Radix direction provider is fixed to `ltr` until an RTL locale exists, so RTL can be switched on later in that one place.
- **Routing:** React Router v8 (`react-router` ^8) replaces the hand-written path switch in `App.tsx` (named in CLAUDE.md section 3 and ADR-0087). Same URLs as today, plus `/` as the type screen when logged in. TanStack Query is **not** introduced: the existing fetch and state modules stay.
- **Routine URL lifecycle (Claude's call):**
  - Once the cards exist, the address becomes `/routines/:id?child=…` (history replace, not push). A reload reopens the saved routine. Because the address is replaced, Back after the cards goes to the page before the type screen (to `/` only when the parent came from `/`).
  - "New routine" in the menu goes to `/` with the text box empty.
  - `/routines/new?child=…` and the child page's "make routine" link redirect to `/?child=…`.
- **Kept as they are:** every `*-api.ts`, `editor-state.ts`, `patch-flow.ts`, `export-flow.ts`, `preview-state.ts`, `crop.ts`, `voice.ts`, `webauthn.ts`, the i18n provider, the PWA files. Views are rewritten on top of them. The old CSS files are removed once nothing uses them.
- **Bundle:** keep an eye on size; the PWA must stay quick on a phone. The build reports the size, and the PR notes it next to today's.

### 6.5 Testing and checks

- Each rewritten screen keeps or replaces its unit tests (behaviour, not class names).
- The Playwright suites are updated where the flow changes (home is now the type screen; the editor layout) and where they use CSS class selectors. axe runs on every changed screen.
- New: the logical-utilities guard test; an e2e check of the core flow on a phone-size and a laptop-size viewport; reduced-motion respected.
- Visual check by Claude in a browser at both sizes, with screenshots in each PR.

### 6.6 Delivery (stories, one PR each, in this order)

1. **Foundation:** Tailwind, shadcn setup, tokens, Inter, logical-utilities guard, React Router with today's routes, top bar with ☰ menu. Old screens still render.
2. **Type screen:** `/` as the type screen, "For whom?" with inline add child, the making-cards state.
3. **Cards:** step list with closed, open and unsure cards, add step, change by sentence, reorder.
4. **Print pane:** layout pills, live preview, download, options, side by side on a laptop.
5. **The rest:** every other screen converted to the new components; old CSS removed.

Each story gets a GitHub issue with acceptance criteria first.

## 7. Records

- **ADR for the styling stack:** Tailwind CSS, shadcn/ui and Radix are a new frontend choice that no ADR covers (ADR-0037 only requires logical CSS). Johan agreed (28 Nov 2026) that it gets its own ADR, written in the first PR with the comparison of the three approaches in section 4.
- **Backlog (Claude's call):** the five stories in 6.6 are added to `docs/backlog.md` as a new epic in the first PR, ahead of the open UI follow-ups (#68, #70) at Johan's request ("core first").

## 8. Left to the builder

- Exact spacing and type scale values within the tokens above; exact copy of new strings (Dutch first, English, both marked draft for native review).
- Which shadcn components beyond the list are needed, and their small adaptations.
- How the open card animates, within "short and subtle".
- The drag-and-drop implementation (pointer events, or a small library if it is accessible and adds no outside calls).
- The breakpoint where the two panes start (around 64 rem).
