// now-next, template version 1.2.0 (PDF-02, template-spec section 2).
// Reads the model built by packages/renderer/src/render/now-next.ts from sys.inputs.model.
// Two large cells per page: "now" first in reading order (left for ltr, right for rtl,
// on top when stacked), "next" second. The now card has the thicker frame. No title band:
// the routine title is the PDF title.
// 1.2.0: library 1.2.0; optional "how to use your cards" page at the end.
// 1.1.0 (S-18): library 1.1.0; card frames, the 3 pt "now" frame included, and the empty
// "next" frame are drawn inside their box (safe margin, PDF-05).
// A changed drawing needs a new template version folder and new golden files.
#import "../../lib/1.2.0/common.typ": *

#let m = json(bytes(sys.inputs.model))
#let g = m.geometry
#show: setup.with(m)

#let cell(heading, c, role, stroke-pt) = block(width: mm(m.cellWidthMm), {
  block(width: 100%, height: mm(g.headingMm), fit(
    (24pt, 20pt, 16pt, 14pt),
    mm(g.headingMm),
    s => text(size: s, weight: "bold", heading),
    words: heading.split(" "),
    weight: "bold",
  ))
  v(mm(g.headingGapMm))
  if c != none {
    card(
      c,
      height: mm(m.cardHeightMm),
      symbol-mm: m.symbolMm,
      inset-mm: g.cardInsetMm,
      label-gap-mm: g.labelGapMm,
      label-mm: g.labelMm,
      sizes: (28pt, 24pt, 20pt, 16pt, 14pt, 12pt),
      stroke-pt: stroke-pt,
      extra: (role: role),
    )
  } else {
    // One-step routine: an empty, dashed "next" frame.
    box(
      width: 100%,
      height: mm(m.cardHeightMm),
      radius: 2mm,
      stroke: (paint: ink, thickness: 1pt, dash: "dashed"),
      outset: inside(1),
    )
  }
})

#for (i, p) in m.pages.enumerate() {
  if i > 0 { pagebreak() }
  let now = cell(m.headings.now, p.now, "now", g.nowStrokePt)
  let next = cell(m.headings.next, p.next, "next", g.nextStrokePt)
  if m.arrangement == "side-by-side" {
    grid(columns: (mm(m.cellWidthMm),) * 2, column-gutter: mm(g.gapMm), now, next)
  } else {
    grid(columns: (mm(m.cellWidthMm),), row-gutter: mm(g.gapMm), now, next)
  }
}

#let how-to = m.at("howTo", default: none)
#if how-to != none {
  pagebreak()
  how-to-page(how-to)
}
