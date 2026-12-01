# S-14 renderer spike: Typst against headless Chromium

Throwaway comparison code for backlog story S-14 (issue #15, decision PDF-01). Findings are in the addendum of `docs/adr/0040-pdf-01-typst-renderer-pinned-version.md`. The real renderer is S-16; do not import from this folder.

## What it does

Both engines render the `vertical-strip` layout on A4 portrait from the same render model (`model.ts`):

- `nl-BE-ochtend.routine.json`, plus the Greek and Bulgarian smoke tests forced onto vertical-strip A4 for the glyph check.
- Symbols are generated fixture PNGs (500 x 500 px). No Sclera assets (C4, PIC-08).
- Font: Noto Sans Regular and Bold from `@expo-google-fonts/noto-sans` (OFL-1.1). The real font pick is S-15.

| File | Role |
|---|---|
| `model.ts` | Loads and validates a routine, maps it to the render model, builds fixture PNGs |
| `typst/vertical-strip.typ` | Typst template reading the model from `sys.inputs` |
| `engines.ts` | Typst through `@myriaddreamin/typst-ts-node-compiler`; HTML plus print CSS through `playwright-core` and the installed Chrome |
| `inspect.ts` | Fonts, text and page size from a PDF (pdfjs-dist); cmap coverage check; date masking |
| `run.ts` | Measures determinism (3 fresh engine runs), cold and warm render time, glyphs, PDF size, engine footprint |
| `spike.test.ts` | Vitest checks; the Chromium half runs locally only |

## Run

```
pnpm --filter @picto/renderer spike                    # both engines
pnpm --filter @picto/renderer spike --engines typst    # Typst only
```

Output goes to `spike/out/` (git-ignored): one PDF per example and engine, three determinism runs, `report.md` and `report.json`.

Chromium uses the Chrome already installed at `/Applications/Google Chrome.app` (override with `SPIKE_CHROME_PATH`). No browser is downloaded. In CI (`CI` set) or without Chrome, the Chromium tests are skipped and the runner reports Chromium as skipped.
