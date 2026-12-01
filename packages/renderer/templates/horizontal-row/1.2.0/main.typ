// horizontal-row, template version 1.2.0 (PDF-02, template-spec section 2).
// Reads the model built by packages/renderer/src/render/row.ts from sys.inputs.model.
// One row of cards per page in reading order: Typst lays grid columns out right to left
// when the text direction is rtl, so `layout.direction` decides where step 1 sits.
// 1.2.0: library 1.2.0; optional "how to use your cards" page at the end.
// 1.1.0 (S-18): library 1.1.0, card frames inside the card box (safe margin, PDF-05).
// A changed drawing needs a new template version folder and new golden files.
#import "../../lib/1.2.0/common.typ": *

#let m = json(bytes(sys.inputs.model))
#let g = m.geometry
#show: setup.with(m)

#let card-h = m.cardHeightMm

#let time-band(c) = block(width: 100%, height: mm(g.timeMm), if c.time != none {
  // One line: 12-hour times shrink rather than wrap.
  fit((14pt, 12pt, 10pt), mm(g.timeMm), s => align(center, text(size: s, c.time)), words: (c.time,), lines: 1)
})

#let column(c) = {
  if m.bands.time {
    time-band(c)
    v(mm(g.timeGapMm))
  }
  card(
    c,
    height: mm(card-h),
    symbol-mm: m.symbolMm,
    inset-mm: g.cardInsetMm,
    label-gap-mm: g.labelGapMm,
    label-mm: g.labelMm,
  )
  if m.bands.done {
    v(mm(g.doneGapMm))
    block(width: 100%, height: mm(g.doneMm), align(center, if c.doneBox { done-box }))
  }
}

#let gap-column = {
  if m.cutLines {
    if m.bands.time { v(mm(g.timeMm + g.timeGapMm)) }
    align(center, cut-line-v(mm(card-h)))
  }
}

#for (i, p) in m.pages.enumerate() {
  if i > 0 { pagebreak() }
  title-band(m)
  v(mm(g.titleGapMm))
  let columns = ()
  let cells = ()
  for (j, c) in p.cards.enumerate() {
    if j > 0 {
      columns.push(mm(g.gapMm))
      cells.push(gap-column)
    }
    columns.push(mm(m.cardWidthMm))
    cells.push(column(c))
  }
  // The row is centred in the body; its cells stay top-aligned so the shorter gap columns
  // (no done band) keep their cut lines level with the cards.
  block(width: 100%, height: mm(m.bodyMm), align(horizon, grid(columns: columns, align: top, ..cells)))
}

#let how-to = m.at("howTo", default: none)
#if how-to != none {
  pagebreak()
  how-to-page(how-to)
}
