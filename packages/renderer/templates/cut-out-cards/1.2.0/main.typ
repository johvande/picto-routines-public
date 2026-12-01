// cut-out-cards, template version 1.2.0 (PDF-02, template-spec section 2).
// Reads the model built by packages/renderer/src/render/cut-out.ts from sys.inputs.model.
// An N-up grid of single cards; location copies arrive as extra cards in the model.
// Cut lines run down the middle of the gaps across the whole grid. Grid cells follow the
// text direction, so for rtl the first card sits top right.
// 1.2.0: library 1.2.0; optional "how to use your cards" page at the end.
// 1.1.0 (S-18): library 1.1.0, card frames inside the card box (safe margin, PDF-05).
// A changed drawing needs a new template version folder and new golden files.
#import "../../lib/1.2.0/common.typ": *

#let m = json(bytes(sys.inputs.model))
#let g = m.geometry
#show: setup.with(m)

#let cols = m.grid.columns
#let rows = m.grid.rows
#let total-w = cols * m.cellWidthMm + (cols - 1) * g.gapMm
#let total-h = rows * m.cellHeightMm + (rows - 1) * g.gapMm

#let cut-lines = {
  for k in range(1, cols) {
    place(top + left, dx: mm(k * (m.cellWidthMm + g.gapMm) - g.gapMm / 2), cut-line-v(mm(total-h)))
  }
  for k in range(1, rows) {
    place(top + left, dy: mm(k * (m.cellHeightMm + g.gapMm) - g.gapMm / 2), cut-line-h(mm(total-w)))
  }
}

#for (i, p) in m.pages.enumerate() {
  if i > 0 { pagebreak() }
  title-band(m)
  v(mm(g.titleGapMm))
  block(width: mm(total-w), height: mm(total-h), {
    if m.cutLines { cut-lines }
    grid(
      columns: (mm(m.cellWidthMm),) * cols,
      rows: (mm(m.cellHeightMm),) * rows,
      column-gutter: mm(g.gapMm),
      row-gutter: mm(g.gapMm),
      ..p.cards.map(c => card(
        c,
        height: mm(m.cellHeightMm),
        symbol-mm: m.symbolMm,
        inset-mm: g.cardInsetMm,
        label-gap-mm: g.labelGapMm,
        label-mm: g.labelMm,
        extra: (copy: c.copy),
      )),
    )
  })
}

#let how-to = m.at("howTo", default: none)
#if how-to != none {
  pagebreak()
  how-to-page(how-to)
}
