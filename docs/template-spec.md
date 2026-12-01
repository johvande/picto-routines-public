# Template spec

Decisions: PDF-01 to PDF-07, A11Y-03, I18N-04, I18N-05, PIC-07.

## 1. Rendering

- Typst, version pinned in `packages/renderer/typst-version.txt`. Upgrading Typst is its own PR with refreshed golden files.
- Input: a validated routine document. Templates are Typst code that read JSON parameters (PDF-02).
- Determinism: fixed PDF metadata (creation date taken from the routine `updatedAt`, fixed producer string, no random IDs). Same document, template version and Typst version give byte-identical output (QA-04).
- Fonts: embedded subsets only, loaded from `packages/renderer/fonts/`. No system fonts.
- A one-day spike against headless Chromium runs before the renderer is locked (PDF-01). Result goes into an ADR addendum.

## 2. Templates (MVP)

| Template | Use | Grid | Notes |
|---|---|---|---|
| `vertical-strip` | Part-of-day strip, top to bottom | 1 column, 3 to 10 cards per page | Optional time left of card, done box right |
| `horizontal-row` | Row left to right | 1 row, 3 to 8 cards, landscape default | Direction follows `layout.direction` |
| `cut-out-cards` | Single cards for velcro and lamination | N-up grid (`cardsPerPage`), cut lines between cards | Location copies print as extra cards |
| `now-next` | One card now, one card next | 2 cells, large | Good for young children (1 activity) |

Shared options: `doneBox` (a per-card tick box), `doneArea` (a "Klaar" card after the last step, where the child puts finished cards; not on `now-next`), `cutLines`, `showTimes`, `showLabels`, `printNotes` (off by default), `colourMode` (`colour` or `bw`), per-step `locationCopy`, `howToPage` (off by default).

`doneArea` (parent research, Johan 30 Nov 2026): the renderer adds the card in `prepare.ts` as one more item after the steps, so the templates draw it like any card and their versions do not change; a routine without the option prints the same bytes as before. Its picture (a dashed place with a tick, `src/render/done-area.ts`) is drawn by the app, not taken from a symbol set, so it adds no credit line and works with every set and in black and white. Its label is `pdf.doneArea.label` ("Klaar") and follows `showLabels`. On cut-out cards it comes before the location copies.

`howToPage` (parent research, Johan 30 Nov 2026), template version 1.2.0 of all four templates and library 1.2.0: one last page "Zo gebruik je de kaarten" with five plain tips (eye level in one fixed place, go through the steps together, move done cards to the Klaar place or tick the box, laminate, Velcro on the same side). No therapy or medical claims (PRV-07). Text from `pdf.howTo.*`, 16 pt down to 6 pt from the top of the content area. The footer repeats every credit of the routine on that page (PDF-03). Without the option 1.2.0 prints the same bytes as 1.1.0 (the `a4-1.1.0` golden cases render the current version). Routines pinned to 1.0.0 or 1.1.0 ignore the option.

## 3. Paper and margins (PDF-05)

- Presets: A4, Letter, A5 in portrait or landscape; custom from 50 mm to 1000 mm per side.
- Safe margin for home printers: 10 mm on every side (starting value, tune with test prints).
- Default paper from locale (A4 in EU, Letter in US), overridable (I18N-05).
- UI hint: "print at 100 percent / actual size".

S-18 values: custom sides outside 50 to 1000 mm are refused (`paper-size`); paper too small for a template's minimum sizes is refused (`paper-too-small`), for example now/next on A5 portrait and every template on 50 by 50 mm. Nothing but the white page background enters the safe margin: from template version 1.1.0, card and done-box frames are drawn inside their box (Typst centres strokes on the outline, so in 1.0.0 half a frame lay in the margin). Tests check every template on A4, Letter and A5 in both orientations plus custom sizes, with the layout probes and by rasterising the PDF at 72 dpi (`src/testing/layout.ts`). Version 1.0.0 stays for routines that pin it. Cut lines follow `cutLines` (default true) on vertical-strip, horizontal-row and cut-out-cards; now/next has none.

## 3a. Black-and-white mode (PDF-06)

`colourMode: bw` prints each set symbol, in this order, with: the set's own variant (`asset.bwVariantPath`); the asset itself when the record is tagged `colour: bw`; the greyscale filter when the record's licence says `modificationAllowed: true`. Otherwise the routine is refused (`bw-not-allowed`, naming set IDs). A missing `modificationAllowed` counts as not allowed. The filter (`src/render/greyscale.ts`) maps each colour to Rec. 709 luma (`round((2126 R + 7152 G + 722 B) / 10000)`), rewriting SVG colour values and PNG pixels or palettes; assets it cannot convert with certainty (embedded images, colour-making filter primitives with or without a namespace prefix, CSS `filter` values other than `none` or an in-file `url(#...)`, CSS comments, unclosed XML comments, `@import` and `<?xml-stylesheet?>`, `hsl()`, external paints, interlaced or 16-bit colour PNGs) are refused (`bw-unsupported-asset`). XML comments are removed before the scan. PNG colour-management chunks (iCCP, sRGB, gAMA, cHRM) are dropped for every colour type. A set variant or a `colour: bw` asset that still has colour (any SVG colour or PNG pixel or palette entry that is not grey, or an iCCP or cHRM chunk) is refused the same way. Parent photos print as uploaded, with a `photo-in-colour` warning.

## 4. Readability rules (A11Y-03)

Starting values, to be validated with a therapist before public beta (QA-05):

| Rule | Starting value |
|---|---|
| Minimum symbol size | 30 mm square on strip and row; 50 mm on cut-out cards; 80 mm on now/next |
| Label size | at least 14 pt, max 2 lines, auto-shrink to 12 pt minimum, then truncate with warning in UI |
| Contrast | label text at least 7:1 on its background |
| Card border | 1 pt, dark grey; "now" frame option thicker |

S-18 enforcement: the planners refuse paper that cannot give the minimum symbol size; labels start at 20 pt (28 pt on now/next) and shrink to 12 pt in at most 2 lines; a label that still does not fit is cut and `RenderResult.warnings` reports `label-truncated` with the step ID (one per step, no label text). Tests cover all four templates on every preset and orientation. Text ink is `#333333` on white (12.6:1, checked by a test). No parent overrides of these values yet.

## 5. Attribution footer (PDF-03, PIC-07)

- Every page, bottom margin, 7 pt, one line per set used on that page (from `symbols.licence.attribution`), plus the app name.
- Templates reserve footer space; tests check the footer never overlaps cards or cut lines.

## 6. Reference PDFs

`packages/renderer/golden/` holds one PDF and PNG set per template per paper size, rendered from `packages/schema/examples/`. The Greek example must render with correct glyphs. CI compares rasterised pages at 150 dpi with a tolerance set in the first renderer story.

S-16 values: PDFs must match byte for byte; PNG pages (the real PDF rasterised with pdfjs-dist and @napi-rs/canvas) fail when more than 0.5 percent of pixels differ by more than 32 in any channel (`packages/renderer/src/testing/raster.ts`). Both run in `pnpm test` and `pnpm test:pdf`. Regenerate with `pnpm --filter @picto/renderer golden:update` and review the new files; the tests never write goldens.
