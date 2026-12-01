# ADR-0087: Tailwind CSS and shadcn/ui for the web app

- Status: Accepted
- Date: 2026-11-28
- Deciders: Johan, 28 Nov 2026 (approach chosen 10:52 CET, record accepted 11:00 CET)
- Register ID: new
- Related register items: PLT-01, PLT-02, PLT-03, I18N-04 (ADR-0037), C6
- MVP-blocking: No

## Context

Question: how do we build the redesigned web app (spec `docs/superpowers/specs/2026-11-28-web-redesign-design.md`): sleek, simple and modern, phone-first and desktop-first for print (PLT-03), with logical CSS only (ADR-0037) and no outside network call at runtime.

Today the views use plain CSS files and hand-written components, with CSS style tests next to them. Three approaches were on the table:

1. **Own design tokens plus about 8 own components, no new libraries.**
   - Fits the repo as it is (plain CSS, logical properties, style tests), with no new dependency and no lock-in.
   - The menu, the card that opens in place and drag on touch are written and kept accessible by hand.
   - This was Claude's recommendation.
2. **Option 1 plus React Aria for the hard widgets** (menu, accessible drag and drop, dialogs).
   - Strong accessibility, but a sizeable dependency for a few widgets.
   - Its built-in announcements carry their own translations next to ICU.
3. **Full rewrite with Tailwind CSS and shadcn/ui** (Radix primitives).
   - Fastest route to a polished modern look and a large, familiar component set.
   - Every screen is rewritten. Some kit components use left and right and must be converted to logical utilities. The existing CSS style tests are replaced.

C6 (avoid lock-in) applies. shadcn/ui is copied into the repo as source, so there is no runtime dependency on the kit itself, only on Radix and a few small helpers.

## Decision

Approach 3, chosen by Johan.

- Tailwind CSS v4 through `@tailwindcss/vite`, with the design tokens in one theme CSS file.
- shadcn/ui components copied into `apps/web/src/components/ui/`, on Radix primitives.
- `lucide-react` icons and the Inter variable font, both bundled from npm (no CDN, no outside call).
- React Router v8 (`react-router` ^8) replaces the hand-written path switch in `App.tsx`. TanStack Query is not introduced.
- The logic modules (`*-api.ts`, `editor-state.ts`, the i18n provider, the PWA files and the like) stay. The views are rewritten on top of them.

## Consequences

- **Logical classes only.** A unit test scans `apps/web/src` and fails on any physical class (`ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `text-left`, `text-right`, `border-l`, `border-r`, `rounded-l`, `rounded-r` and similar). It replaces today's CSS style tests. Kit components are converted to `ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `text-start`, `text-end`, `border-s`, `border-e`, `rounded-s`, `rounded-e`. The Radix direction provider is fixed to `ltr` until an RTL locale exists; it is the one place to switch, so RTL can be switched on later.
- **CSS layers.** The layer order is `legacy, theme, utilities` (declared in `apps/web/src/styles/tokens.css`). Every legacy or third-party stylesheet with element or class rules goes in `@layer legacy`, so its element rules never beat a utility on the new components; a layer not named in that statement would land above the utilities. Exempt: Tailwind-directive CSS such as `tw-animate-css` (its `@utility` and `@keyframes` rules are placed by Tailwind) and font-face-only files such as `@fontsource-variable/inter`. Story 5 adds `base` for the Tailwind preflight. A test checks that `tokens.css` names no other layer.
- **No Tailwind preflight until story 5.** The old CSS files stay in use while old screens are converted, so the reset is left out until the last screen is converted and the old CSS is removed.
- **Component code is ours to maintain.** Copied shadcn/ui source does not update itself. Fixes and upgrades are made by hand, and each copy is checked for logical classes and for ICU strings (no hard-coded text).
- **Dependencies added:** `tailwindcss`, `@tailwindcss/vite`, the `radix-ui` meta package (one package for all Radix primitives; the build tree-shakes the ones not used), `tw-animate-css` (the menu's enter and exit animations), `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `@fontsource-variable/inter`, `react-router`.
- **Bundle size** is watched: the build reports it and each PR notes it next to the current figure.
- **Existing tests** keep passing. The Playwright suites that use CSS class selectors are updated as screens change.
- Delivery is five stories, one PR each, in the `Web redesign` epic of `docs/backlog.md`. Story 1 (foundation) is issue #105.
