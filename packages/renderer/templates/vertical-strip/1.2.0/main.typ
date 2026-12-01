// vertical-strip, template version 1.2.0 (PDF-02, template-spec section 2).
// Reads the model built by packages/renderer/src/render/strip.ts from sys.inputs.model.
// Pagination, footer credits, sizes and dates come from the model; this file only draws.
// 1.2.0: optional "how to use your cards" page at the end.
// 1.1.0 (S-18): card and done-box frames are drawn inside their box. Typst centres a
// stroke on the box outline, so in 1.0.0 a card on the edge of the content area put half
// its frame into the 10 mm safe margin (PDF-05).
// A changed drawing needs a new template version folder and new golden files.

#let m = json(bytes(sys.inputs.model))
#let g = m.geometry
#let ink = rgb("#333333")
#let mm(v) = v * 1mm
#let d = m.date

// A frame of `stroke-pt` drawn inside its box (negative outset of half the stroke).
#let inside(stroke-pt) = -stroke-pt * 0.5pt

// Position probe for the layout tests (footer never overlaps cards, ADR-0042).
#let mark(kind, extra: (:)) = context [#metadata((
  kind: kind,
  page: here().page(),
  y: here().position().y / 1mm,
  ..extra,
)) <picto-layout>]

// Largest size from `sizes` whose text fits in the available width and height `h`, in at
// most `lines` lines when given. `words` are the unbreakable pieces of the text: a line
// wider than the space would overflow sideways, so each must fit the width on its own.
// The smallest size is clipped if even that does not fit; `overflow` names a probe for it.
// `probe` reports the size and line count used.
#let fit(sizes, h, make, words: (), weight: "regular", lines: none, overflow: none, probe: none) = layout(size => {
  let height(s) = measure(block(width: size.width, make(s))).height
  let lines-height(s, n) = measure(text(size: s, weight: weight, range(n).map(_ => "Xg").join(linebreak()))).height
  let fits(s) = (
    height(s) <= h
      and (lines == none or height(s) <= lines-height(s, lines) + 0.1pt)
      and words.all(w => measure(text(size: s, weight: weight, w)).width <= size.width)
  )
  let pick = sizes.find(fits)
  let s = if pick == none { sizes.last() } else { pick }
  // Even the smallest size does not fit: the text is cut, either after `lines` lines or at
  // the side for a word wider than the space, so the probe reports it as truncated
  // (template-spec 4). Only the first case needs the extra clipping block.
  let truncated = pick == none and lines != none
  let clip-lines = truncated and height(s) > lines-height(s, lines) + 0.1pt
  block(width: size.width, height: h, clip: true, {
    if pick == none and overflow != none { place(top, mark(overflow)) }
    if probe != none {
      let one = lines-height(s, 1)
      let step = lines-height(s, 2) - one
      let n = 1 + calc.round((height(s) - one) / step)
      place(top, mark(probe, extra: (
        size: s / 1pt,
        lines: if clip-lines { lines } else { n },
        truncated: truncated,
      )))
    }
    align(horizon, if clip-lines {
      block(width: size.width, height: lines-height(s, lines), clip: true, make(s))
    } else { make(s) })
  })
})

// "How to use your cards" page (layout.options.howToPage, from 1.2.0): a heading and a
// numbered list, as large as fits the content area, 16 pt down to 6 pt, from the top. Plain tips only,
// no therapy claims (PRV-07). The model gives the translated text.
#let how-to-page(h) = layout(size => {
  let body(s) = {
    block(text(size: s * 1.5, weight: "bold", h.title))
    v(s)
    set par(leading: 0.5em)
    set text(size: s)
    enum(spacing: s * 0.9, ..h.items)
  }
  let fits(s) = measure(block(width: size.width, body(s))).height <= size.height
  let s = (16pt, 14pt, 12pt, 10pt, 8pt, 6pt).find(fits)
  // Top of the page; clipped only if even 6 pt does not fit (tiny custom paper).
  block(width: size.width, height: size.height, clip: true, body(if s == none { 6pt } else { s }))
})

#let footer-body = context {
  // A page Typst adds beyond the plan gets no credits; the renderer refuses it (page-overflow).
  // The how-to page after the plan repeats the routine's credits (PDF-03: every page).
  let extra = m.at("howTo", default: (credits: ()))
  let page = m.pages.at(here().page() - 1, default: (credits: extra.credits))
  let h = mm(m.footerMm - g.footerPadMm)
  block(width: 100%, height: mm(m.footerMm), {
    place(top, mark("footer-top"))
    place(bottom, mark("footer-bottom"))
    place(bottom, block(width: 100%, height: h, fit((g.footerSizePt * 1pt, 6pt), h, s => {
      set text(size: s)
      set par(leading: 1.2mm, spacing: 1.2mm)
      grid(
        columns: (1fr, auto),
        column-gutter: mm(g.footerGapMm),
        page.credits.join(linebreak()),
        align(end, m.appLine),
      )
    }, words: page.credits.map(c => c.split(" ")).flatten(), overflow: "footer-overflow")))
  })
}

#set document(
  title: m.title,
  author: (),
  date: datetime(year: d.year, month: d.month, day: d.day, hour: d.hour, minute: d.minute, second: d.second),
)
#set page(
  width: mm(m.paper.widthMm),
  height: mm(m.paper.heightMm),
  margin: (x: mm(g.marginMm), top: mm(g.marginMm), bottom: mm(g.marginMm + m.footerMm)),
  footer: footer-body,
  footer-descent: 0mm,
)
#set text(
  font: m.fonts,
  fallback: false,
  size: 14pt,
  lang: m.lang,
  region: m.region,
  dir: if m.dir == "rtl" { rtl } else { ltr },
  hyphenate: false,
  // No punctuation hanging past the line end: a right-aligned "μ.μ." would lose its
  // last period to the clip of its cell.
  overhang: false,
)
#set par(leading: 0.4em, spacing: 0pt)
#set block(spacing: 0pt)

#let symbol(r) = image(r.image, width: mm(g.symbolMm), height: mm(g.symbolMm), fit: "contain")

#let card(r) = box(
  width: 100%,
  height: mm(g.rowMm),
  stroke: 1pt + ink,
  outset: inside(1),
  radius: 2mm,
  inset: mm(g.cardInsetMm),
  if r.label == none {
    align(center + horizon, symbol(r))
  } else {
    grid(
      columns: (mm(g.symbolMm), 1fr),
      column-gutter: mm(g.labelGapMm),
      align: (center + horizon, start + horizon),
      symbol(r),
      // template-spec section 4: labels at most 2 lines, 20 pt down to 12 pt.
      fit(
        (20pt, 16pt, 14pt, 12pt),
        mm(g.rowMm - 2 * g.cardInsetMm),
        s => text(size: s, r.label),
        words: r.label.split(" "),
        lines: 2,
        probe: "label",
      ),
    )
  },
)

#let done-box = box(width: 12mm, height: 12mm, stroke: 1pt + ink, outset: inside(1), radius: 1mm, place(top, mark("done-box")))

#let row(r) = block(width: 100%, height: mm(g.rowMm), breakable: false, {
  place(top, mark("row-start"))
  place(bottom, mark("row-end"))
  let columns = ()
  let cells = ()
  if m.columns.time {
    // One line: 12-hour times such as "6:30 μ.μ." shrink rather than wrap.
    columns.push(mm(g.timeColMm))
    cells.push(align(horizon, if r.time != none {
      fit((14pt, 12pt, 10pt), 7mm, s => align(end, text(size: s, r.time)), words: (r.time,), lines: 1)
    }))
  }
  columns.push(1fr)
  cells.push(card(r))
  if m.columns.done {
    columns.push(mm(g.doneColMm))
    cells.push(align(center + horizon, if r.doneBox { done-box }))
  }
  grid(columns: columns, column-gutter: mm(g.colGapMm), rows: mm(g.rowMm), ..cells)
})

#let gap = block(width: 100%, height: mm(g.gapMm), if m.cutLines {
  place(horizon, line(length: 100%, stroke: (paint: rgb("#888888"), thickness: 0.5pt, dash: "dashed")))
  place(top, mark("cut-line"))
})

#for (i, p) in m.pages.enumerate() {
  if i > 0 { pagebreak() }
  // Title: one line at 22 to 14 pt; a very long title may take two lines at the small sizes.
  block(width: 100%, height: mm(g.titleMm), fit(
    (22pt, 18pt, 16pt, 14pt),
    mm(g.titleMm),
    s => text(size: s, weight: "bold", m.title),
    words: m.title.split(" "),
    weight: "bold",
  ))
  v(mm(g.titleGapMm))
  for (j, r) in p.rows.enumerate() {
    if j > 0 { gap }
    row(r)
  }
}

#let how-to = m.at("howTo", default: none)
#if how-to != none {
  pagebreak()
  how-to-page(how-to)
}
