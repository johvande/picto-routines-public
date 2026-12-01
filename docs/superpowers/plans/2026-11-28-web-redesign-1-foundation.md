# Web redesign, story 1: foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put Tailwind v4, shadcn/ui, the design tokens, the Inter font, a logical-classes guard, React Router and a top bar with a ☰ menu under the existing web app, with every existing screen still working and looking as today.

**Architecture:**
- Tailwind is loaded **without its preflight reset** in this story (theme and utilities layers only), so the old screens keep their `app.css` look until story 5 removes it.
- New UI lives in `apps/web/src/components/` (shadcn copies in `components/ui/`, app components beside them).
- React Router v7 (declarative mode) replaces the path switch in `App.tsx`. The URLs stay the same, and tests render through a memory router.

**Tech Stack:** React 19, TypeScript strict, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui (Radix primitives), `lucide-react`, `@fontsource-variable/inter`, React Router v7, react-intl, Vitest, Playwright with axe.

**Spec:** `docs/superpowers/specs/2026-11-28-web-redesign-design.md` (sections 3, 6.3, 6.4, 6.5 and 6.6 story 1).

**Roadmap:** stories 2 to 5 (type screen, cards, print pane, the rest) each get their own plan, written once the story before them is merged:
- `…-2-type-screen.md`
- `…-3-cards.md`
- `…-4-print-pane.md`
- `…-5-the-rest.md`

## Global Constraints

- Every user-facing string goes through react-intl with keys in both `packages/i18n/messages/nl.json` and `en.json` under `messages`, and each new key gets `"draft-llm"` in `_meta.review`. No hard-coded UI text, and no therapy, treatment or medical claims.
- Logical CSS only: no `ml-`/`mr-`/`pl-`/`pr-`/`left-`/`right-`/`text-left`/`text-right`/`border-l`/`border-r`/`rounded-l`/`rounded-r` (and similar) classes, and no physical CSS properties.
- WCAG 2.2 AA; touch targets at least 3 rem (48 px); axe passes on every changed screen.
- No outside network call from the web app at runtime: the font and icons are bundled from npm.
- TypeScript `strict` and `noUncheckedIndexedAccess`; no `any` without a comment that says why.
- Tokens, exactly: page `#f3f5f7`, surface `#ffffff`, text `#111827`, muted `#6b7280`, line `#e5e7eb`, accent `#0f766e`, accent-ink `#ffffff`, accent-soft `#e6f2f1`, unsure-soft `#fff8eb`, unsure-ink `#b45309`, danger `#b42318`. Base font size `1.0625rem`, Inter variable with the system sans as fallback.
- One story, one branch, one PR: `story/<issue>-web-foundation`. The PR body ticks each acceptance criterion with evidence. Johan merges.
- All existing tests keep passing: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter web test:e2e`.

## Review Focus

1. **Deep links and reloads on every existing URL** (`/children/:id/start`, `/routines/:id?child=`, `/login/finish#token=…`) must still open the same screen after the router swap. Tested in Task 4 with one case per route.
2. **The login token in the fragment** must reach `FinishLoginPage` even though `main.tsx` strips it from the address bar before the router mounts. Tested in Task 4.
3. **The old screens without Tailwind's preflight** must look exactly as before. Checked in Task 6 with the existing e2e suites and before/after screenshots.
4. **Keyboard use of the ☰ menu**: open with Enter or Space, arrow keys, Escape closes and focus returns to the button. Tested in Task 5 with Playwright.
5. **A logged-out visitor**: the menu must not offer pages that need a session except "Log in", and it must never show "Log out". Tested in Task 5.

---

### Task 1: Issue, branch, ADR and backlog

**Files:**
- Create: `docs/adr/0087-new-tailwind-and-shadcn-for-the-web-app.md`
- Modify: `docs/adr/README.md` (index row), `docs/backlog.md` (new epic with the five stories)

- [ ] **Step 1:** Create the GitHub issue "Web redesign 1: foundation" from `.github/ISSUE_TEMPLATE/story.md`. Use the labels `story` and the frontend epic label (`gh label list`; if there is no fitting epic label, use `story` only). Put this task list's acceptance criteria in it: Tailwind and tokens, Inter, guard test, shadcn button and dropdown menu, router with the same URLs, top bar with ☰ menu, the old screens unchanged, all suites green.
- [ ] **Step 2:** Create the branch `story/<issue>-web-foundation` from `origin/main`.
- [ ] **Step 3:** Write ADR-0087 from `docs/adr/template.md`.
  - **Status:** Accepted. **Deciders:** Johan, 28 Nov 2026 (approach 10:52 CET, ADR 11:00 CET). **Register ID:** new. **Related:** PLT-01, PLT-02, PLT-03, I18N-04 (ADR-0037), C6.
  - **Context:** spec section 4, all three approaches with their trade-offs.
  - **Decision:** approach 3. Tailwind v4, shadcn/ui copied into the repo, Radix primitives, lucide icons, Inter bundled, React Router v7.
  - **Consequences:** logical-classes guard, no preflight until story 5, component code is ours to maintain, dependency list.
- [ ] **Step 4:** Add the row to `docs/adr/README.md`, and add the epic "Web redesign" with stories 1–5 (one line each, spec 6.6) to `docs/backlog.md`, ahead of the open UI follow-ups.
- [ ] **Step 5:** Commit: `docs: ADR-0087 Tailwind and shadcn/ui for the web app; redesign epic in the backlog`.

### Task 2: Tailwind v4, tokens and Inter, without preflight

**Files:**
- Modify: `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/src/main.tsx`
- Create: `apps/web/src/styles/tokens.css`
- Test: `apps/web/src/styles/tokens.test.ts`

**Interfaces:**
- Produces: Tailwind theme colours `page`, `surface`, `ink`, `muted`, `line`, `accent`, `accent-ink`, `accent-soft`, `unsure-soft`, `unsure-ink`, `danger` (usable as `bg-accent`, `text-muted`, …), and the font family `sans` = Inter. Later tasks and stories use only these names.

- [ ] **Step 1: Write the failing test** `tokens.test.ts`:
  - `it('defines every design token with the spec value')`: read `tokens.css` and expect it to contain each of `--color-page: #f3f5f7`, `--color-surface: #ffffff`, `--color-ink: #111827`, `--color-muted: #6b7280`, `--color-line: #e5e7eb`, `--color-accent: #0f766e`, `--color-accent-ink: #ffffff`, `--color-accent-soft: #e6f2f1`, `--color-unsure-soft: #fff8eb`, `--color-unsure-ink: #b45309`, `--color-danger: #b42318`.
  - `it('loads Tailwind theme and utilities but not preflight')`: expect the file to contain `tailwindcss/theme.css` and `tailwindcss/utilities.css`, and not to contain `@import 'tailwindcss';`, `@import "tailwindcss";` or `preflight`.
  - `it('bundles Inter and imports the tokens from the entry')`: expect `main.tsx` to contain `import '@fontsource-variable/inter'` and `import './styles/tokens.css'`.
- [ ] **Step 2:** Run `pnpm --filter web exec vitest run src/styles/tokens.test.ts`. Expected: FAIL (file missing).
- [ ] **Step 3:** Run `pnpm --filter web add tailwindcss @tailwindcss/vite @fontsource-variable/inter`, then add `tailwindcss()` to the Vite plugins.
- [ ] **Step 4:** Write `tokens.css`: `@layer theme, utilities;`, then the theme and utilities imports with `layer(...)`, then an `@theme` block with the tokens above, and `--font-sans: 'Inter Variable', system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif;`. Import Inter and the tokens in `main.tsx` **before** `./app.css`, so the old styles win where both apply.
- [ ] **Step 5:** Run the test (PASS), then `pnpm --filter web build`. Expected: the build succeeds. Write down the JS and CSS sizes from the build output for the PR.
- [ ] **Step 6:** Commit: `feat(web): Tailwind v4 theme tokens and bundled Inter, without preflight`.

### Task 3: Logical-classes guard

**Files:**
- Create: `apps/web/src/styles/logical-classes.ts`, `apps/web/src/styles/logical-classes.test.ts`

**Interfaces:**
- Produces: `findPhysicalClasses(source: string): string[]`, which returns each physical Tailwind class token found, and `findPhysicalCss(source: string): string[]`, which returns each physical CSS declaration found.

- [ ] **Step 1: Write the failing tests:**
  - `it.each(['ml-2','mr-4','pl-1','pr-6','-mr-1','left-0','right-2','text-left','text-right','border-l','border-r-2','rounded-l-md','rounded-tr-lg','float-left','scroll-ml-2','sm:pl-4','hover:mr-1'])('flags %s', ...)`: `findPhysicalClasses(\`className="${c}"\`)` equals `[c]`.
  - `it.each(['ms-2','me-4','ps-1','pe-6','-me-1','start-0','end-2','text-start','text-end','border-s','border-e-2','rounded-s-md','rounded-se-lg','px-4','mx-auto','inset-x-0'])('accepts %s', ...)`: returns `[]`.
  - `it('ignores words in prose')`: `findPhysicalClasses('// move it to the left side, then right')` equals `[]`.
  - `findPhysicalCss`: it flags `margin-left: 1px`, `padding-right:0`, `left: 0`, `text-align: right` and `border-left: 1px solid`, and accepts `margin-inline-start: 1px` and `inset-inline-end: 0`.
  - `it('finds no physical classes or CSS in apps/web/src')`: walk `apps/web/src` for `.ts`, `.tsx` and `.css` files, skipping `*.test.*` and this guard's own files, and expect both functions to return `[]` for every file. Report `file: token` on failure.
- [ ] **Step 2:** Run `pnpm --filter web exec vitest run src/styles/logical-classes.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement both functions in `logical-classes.ts`.
  - Class tokens: match whole tokens (bounded by start, whitespace, a quote or a backtick), with any `variant:` prefixes stripped. A token is physical when it matches `^-?(m[lr]|p[lr]|scroll-[mp][lr]|left|right|border-[lr](-.*)?|rounded-([lr]|t[lr]|b[lr])(-.*)?|text-(left|right)|float-(left|right))(-.*)?$`, where `left`, `right`, `m[lr]` and `p[lr]` need a `-` suffix and `text-`/`float-` need the exact word.
  - CSS: match a declaration name in `margin-left|margin-right|padding-left|padding-right|left|right|border-left(-\w+)?|border-right(-\w+)?` followed by `:`, or `text-align:\s*(left|right)`, or `float:\s*(left|right)`.
- [ ] **Step 4:** Run the test. Expected: PASS, including the repo-wide case. If the existing CSS has a physical property, fix it to its logical form in this task.
- [ ] **Step 5:** Commit: `test(web): guard against physical classes and CSS (I18N-04)`.

### Task 4: React Router with today's URLs

**Files:**
- Modify: `apps/web/src/App.tsx`, `apps/web/src/main.tsx`, `apps/web/src/App.test.tsx`, `apps/web/package.json`

**Interfaces:**
- Produces: `AppRoutes({ hash }: { hash?: string }): JSX.Element`, which uses `useLocation()` and renders the same screen for each path as today's switch, and `App({ path, search, hash }: AppProps)`, which keeps today's props and wraps `AppRoutes` in `<MemoryRouter initialEntries={[path + search]}>` for tests and server rendering. `main.tsx` renders `<BrowserRouter><AppRoutes hash={hash} /></BrowserRouter>`.

- [ ] **Step 1: Write the failing tests** in `App.test.tsx`, keeping the existing ones:
  - `it.each` over `['/credits', '/login', '/children', '/settings/privacy', '/settings/account', '/saved', '/routines/new?child=c1', '/children/c1/start', '/children/c1/routines', '/children/c1/routines/r1/history', '/routines/r1?child=c1']`. Each renders a screen-specific marker: its `<h1>` text from the message file, or for loading screens their loading text. The expected markers are whatever each screen renders today, captured by running the cases on `main` before the change. Write the literals into the test.
  - `it('passes the mailed token to the finish page')`: render `App` with path `/login/finish` and hash `#token=t`, and expect the finish page's address look-up state, as today.
  - `it('decodes ids and refuses malformed ones as today')`: `/children/%E0%A4%A/start` renders the home page.
  - `it('is driven by React Router')`: `App.tsx` source contains `from 'react-router'`.
- [ ] **Step 2:** Run `pnpm --filter web exec vitest run src/App.test.tsx`. Expected: only the router-source test fails.
- [ ] **Step 3:** Run `pnpm --filter web add react-router`. Rewrite the switch as `<Routes>` with the same patterns. A small `useDecodedParam(name)` helper returns `undefined` for malformed ids, as `decodedId` does today. Search params come from `useSearchParams()`.
- [ ] **Step 4:** Run the web unit tests, then `pnpm --filter web test:e2e`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat(web): React Router with today's URLs`.

### Task 5: shadcn setup, button, dropdown menu and the top bar

**Files:**
- Create: `apps/web/components.json`, `apps/web/src/lib/cn.ts`, `apps/web/src/components/ui/button.tsx`, `apps/web/src/components/ui/dropdown-menu.tsx`, `apps/web/src/components/TopBar.tsx`, `apps/web/src/components/TopBar.test.tsx`, `apps/web/e2e/top-bar.spec.ts`
- Modify: `apps/web/tsconfig.json` and `vite.config.ts` (alias `@/` → `src/`), `apps/web/src/App.tsx` (top bar above the routes), `apps/web/src/I18nProvider.tsx` (Radix `DirectionProvider` with `ltr` for every current locale), both message files

**Interfaces:**
- Consumes: the tokens (Task 2), `AppRoutes` (Task 4), `fetchMe()` and `logOut()` from `features/auth/auth-api`.
- Produces: `cn(...inputs: ClassValue[]): string`; `Button` with variants `primary | secondary | ghost | danger`, sizes `md | lg` (both at least `min-h-12`) and pill corners; the shadcn `DropdownMenu*` parts; and `TopBar({ me, onLogout, title }: { me: Me | null; onLogout: () => void; title?: ReactNode })`.

- [ ] **Step 1:** Run `pnpm --filter web dlx shadcn@latest init`: style new-york, base colour neutral, CSS variables on, aliases `@/components`, `@/lib`, `@/components/ui`, and the CSS file `src/styles/tokens.css`. Then run `shadcn add button dropdown-menu`. Map the shadcn variables (`--primary`, `--background`, …) to the tokens of Task 2 and delete any colours shadcn added that are not tokens. Convert every physical class in the copied files to its logical form, until Task 3's guard passes.
- [ ] **Step 2: Write the failing tests** in `TopBar.test.tsx`, rendered with `renderToStaticMarkup` inside `I18nProvider` and `MemoryRouter`:
  - `it('shows the menu button with an accessible name')`: the markup contains a button with `aria-label` equal to the nl `topbar.menu` text.
  - `it('shows the title when given')`.
  - `it('lists the menu entries for a parent with a session')`: render the menu content open (or test the exported `menuEntries(me)` helper). In this order: `nav.newRoutine` → `/`, `nav.children` → `/children`, `nav.savedRoutines` → `/children`, `nav.saved` → `/saved`, `nav.settings` → `/settings/privacy`, `nav.account` → `/settings/account`, `nav.credits` → `/credits`, then `auth.logout` (button).
  - `it('offers only login and credits without a session')`: `menuEntries(null)` gives `nav.login` → `/login` and `nav.credits` → `/credits`, with no `auth.logout`.
- [ ] **Step 3:** Run the test. Expected: FAIL (module missing).
- [ ] **Step 4:** Implement `TopBar` with `menuEntries(me: Me | null): MenuEntry[]` (`MenuEntry = { id: MessageId; href: string } | { id: 'auth.logout'; action: 'logout' }`) in `TopBar.tsx`.
  - **Layout:** a slim bar (`bg-surface`, a `border-line` bottom line, `min-h-14`). The title sits at the start, and an icon `Button` (lucide `Menu`, ghost, `size-12`) at the end opens the `DropdownMenu`.
  - **Strings:** add `topbar.menu` ("Menu" / "Menu"), `nav.newRoutine` ("New routine" / "Nieuwe routine") and `nav.savedRoutines` ("Saved routines" / "Bewaarde routines") to both message files, each with `draft-llm` in `_meta.review`.
  - **Placement:** render `TopBar` in `AppRoutes` above every screen. It uses the session from `fetchMe()`, the way `HomePage` does today. Keep the old home links unchanged for now.
- [ ] **Step 5: Write the e2e test** `top-bar.spec.ts` against the fake API:
  - Logged in: Tab to the menu button, Enter opens it, ArrowDown moves between entries, and Escape closes it with focus back on the button. Clicking "Kinderen" opens `/children`.
  - Logged out: only "Inloggen" and "Bronvermelding" are shown.
  - axe has no violations with the menu closed and open.
- [ ] **Step 6:** Run the unit tests and the new spec, then the full e2e. Expected: all pass. If an existing spec now finds a duplicate link name (for example "Kinderen" on the home page and in the menu), make its selector more specific (`getByRole('main').getByRole(…)`) rather than changing the screen.
- [ ] **Step 7:** Commit: `feat(web): shadcn button and menu, top bar on every screen`.

### Task 6: Verify the old screens and open the PR

**Files:** none new (screenshots go in the PR, not the repo).

- [ ] **Step 1:** Run `pnpm lint && pnpm typecheck && pnpm test && pnpm --filter web test:e2e`. Expected: all green.
- [ ] **Step 2:** Run `pnpm dev:apps` against the fake API or the dev stack. Take screenshots at 390×844 and 1280×800 of `/`, `/children`, `/routines/new?child=…` and `/saved`, on `main` and on the branch. Expected: identical apart from the top bar.
- [ ] **Step 3:** Run `pnpm --filter web build` and compare the JS and CSS sizes with `main`. Put the numbers in the PR body.
- [ ] **Step 4:** Push the branch, then open the PR with the template. Tick each acceptance criterion with its test name, screenshot or command output, link ADR-0087, and add "Johan reviews and merges".
