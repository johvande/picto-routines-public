# ADR-0040: Typst renderer, pinned version

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PDF-01
- Related register items: QA-04, BE-02
- MVP-blocking: Yes

## Context

Question: Rendering engine.

Options considered: (a) Typst; (b) HTML/CSS via headless Chromium (Playwright); (c) WeasyPrint; (d) Programmatic (pdf-lib, ReportLab).

Trade-offs: (a) fast, deterministic, strong typography, smaller community; (b) same HTML as preview, heavy, output can vary across Chromium versions; (c) print-CSS focused, Python, slower on large docs (UNVERIFIED); (d) full control, every layout hand-coded.

## Decision

Recommendation accepted as written: (a) Typst pinned to a version, with golden-file tests. Run a one-day spike against (b) before locking.

## Consequences

- The renderer package wraps a pinned Typst version; golden-file tests lock output.
- A one-day spike against headless Chromium runs before the renderer is locked; the spike result is recorded as an addendum to this ADR.

## Addendum: S-14 spike findings

- Date: 2026-10-30. Story S-14 (issue #15). Code: `packages/renderer/spike/` (see its README). Run: `pnpm --filter @picto/renderer spike`.
- Result: **no blocker found. Typst stays.**

### Setup

| Item | Typst | Headless Chromium |
|---|---|---|
| Engine | Typst 0.14.2 via `@myriaddreamin/typst-ts-node-compiler` 0.7.0 (prebuilt NAPI binary, no install script) | Chrome 156.0.8078.74 (installed copy on the MacBook) driven by `playwright-core` 1.64.1; no browser download |
| Template | `spike/typst/vertical-strip.typ` | HTML plus print CSS generated in `spike/engines.ts` |
| Input | Same render model for both: `nl-BE-ochtend.routine.json` on vertical-strip A4 portrait; Greek and Bulgarian smoke tests forced onto vertical-strip A4 for the glyph check | same |
| Font | Noto Sans Regular and Bold from `@expo-google-fonts/noto-sans` 0.4.2 (OFL-1.1), passed as font blobs | same files, inlined as `@font-face` data URLs |
| Symbols | 7 generated 500 x 500 px RGB fixture PNGs, one per step (no Sclera assets, C4) | same PNGs as data URLs |

Machine: MacBook Pro, darwin-arm64, Node 26.13.0. Numbers come from one machine and are indicative only.

### Results

| Criterion | Typst | Headless Chromium |
|---|---|---|
| Renders vertical-strip, A4 | Yes, 1 page, 210 x 297 mm | Yes, 1 page, 209.9 x 297 mm (Chrome rounds the A4 width to 595.2 pt) |
| Byte determinism, 3 runs, fresh engine per run | Identical (sha256 `a0434693...`); also identical across two separate processes | Not identical. The 3 files differ only in `/CreationDate` and `/ModDate` (wall clock, 2 bytes); identical once those are masked |
| Render time, cold (engine start plus first render) | about 150 ms | about 860 to 990 ms |
| Render time, warm (median of 10, engine reused) | about 75 ms | about 365 to 405 ms |
| Glyphs, Greek sample (`el-GR`) | Correct, incl. tonos (Δείπνο, Ύπνος); only NotoSans-Regular and NotoSans-Bold embedded; all labels in the text layer | Same result |
| Glyphs, Bulgarian sample (`bg-BG`) | Correct; only Noto Sans embedded; all labels in the text layer | Same result |
| PDF size nl-BE / el-GR / bg-BG | 55 / 40 / 39 KiB | 62 / 37 / 36 KiB |
| Engine footprint | Native binary package 44 MiB (darwin-arm64, measured); 50 MiB unpacked for linux-x64-gnu (registry metadata); JS wrapper 44 KiB | `playwright-core` 13 MiB plus a Chrome or Chromium build. Browser size NOT VERIFIED: the installed Chrome is outside the repo and no browser download was allowed |

Glyph support was checked three ways: the font cmap covers every character of title and labels, pdfjs finds only the two Noto Sans faces in each PDF (no fallback font), and the extracted text contains every label. The six PDFs were also inspected visually; no missing-glyph boxes.

"Image size" in the story is read two ways: output PDF size and engine footprint (container image size). Both are in the table.

### Observations

- Chromium cannot reach byte identity on its own. `page.pdf()` stamps the current time and offers no option to set it, and `/Creator` carries the browser user agent including the host OS. Byte-identical golden files (QA-04) would need a post-processing step that rewrites the PDF metadata. Typst takes the date from the document (`updatedAt`) and writes a content-derived `/ID`.
- Typst renders about 5 times faster warm and about 6 times faster cold, and runs in-process without a browser pool.
- Layout and text quality were equivalent for this layout. Chromium needed the CSS page margin box (`@page { @bottom-center }`) for a footer on every page; a `position: fixed` footer pushed onto a second page.
- Risk for S-16: typst.ts 0.7.0 loads host system fonts (a probe resolved `Arial` to ArialMT and CJK text to STSong on macOS) and its bundled Libertinus Serif, and its Node API has no switch to turn system fonts off. The spike PDFs embedded only Noto Sans, so the results stand, but the real renderer must guard against host fonts (see `docs/open-questions.md`, S14-1).
- The Chromium half ran on Johan's MacBook only. CI runs the Typst half of `spike.test.ts` (Linux) and skips the Chromium half.

### Consequences for later stories

- S-16 wraps Typst 0.14.2. The distribution choice (typst.ts NAPI wrapper or the official CLI) and the system-font guard are raised as S14-1 in `docs/open-questions.md`.
- The spike code is not a dependency of anything and can be deleted once S-16 lands.
