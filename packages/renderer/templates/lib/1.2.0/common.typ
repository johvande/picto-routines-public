// Shared drawing helpers for the card templates (horizontal-row, cut-out-cards, now-next),
// library version 1.2.0. Templates import this file by its versioned path, so a change here
// needs a new library version folder and new golden files for every template that moves
// to it. vertical-strip keeps its own copy of these helpers.
// 1.2.0: adds how-to-page; nothing else changed.
// 1.1.0 (S-18): card frames are drawn inside the card box. Typst centres a stroke on the
// box outline, so in 1.0.0 half of each frame lay outside the box, and a card on the edge
// of the content area put ink into the 10 mm safe margin (PDF-05).
// Pagination, footer credits, sizes and dates come from the model built in TypeScript
// (packages/renderer/src/render/*.ts); these helpers only draw.

#let ink = rgb("#333333")
#let cut-paint = rgb("#888888")
#let mm(v) = v * 1mm

// A frame of `stroke-pt` drawn inside its box: a negative outset shrinks the outline by
// half the stroke, so the outer edge of the stroke is the box edge.
#let inside(stroke-pt) = -stroke-pt * 0.5pt

// Position probe for the layout tests (footer never overlaps cards, ADR-0042). `x` and
// `y` are millimetres from the left and top page edges.
#let mark(kind, extra: (:)) = context [#metadata((
  kind: kind,
  page: here().page(),
  x: here().position().x / 1mm,
  y: here().position().y / 1mm,
  ..extra,
)) <picto-layout>]

// Largest size from `sizes` whose text fits in the available width and height `h`, in at
// most `lines` lines when given. `words` are the unbreakable pieces of the text: a line
// wider than the space would overflow sideways, so each must fit the width on its own.
// The smallest size is clipped if even that does not fit; `overflow` names a probe for it.
// `probe` reports the size and line count used. Same rules as vertical-strip.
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

// Attribution footer (PDF-03): the credits of the symbols on this page, left; app line, right.
#let footer-body(m) = context {
  let g = m.geometry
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

// Document, page and text setup shared by the templates: fixed metadata (QA-04), the safe
// margin with the footer band below it, embedded fonts only, reading direction.
#let setup(m, body) = {
  let g = m.geometry
  let d = m.date
  set document(
    title: m.title,
    author: (),
    date: datetime(year: d.year, month: d.month, day: d.day, hour: d.hour, minute: d.minute, second: d.second),
  )
  set page(
    width: mm(m.paper.widthMm),
    height: mm(m.paper.heightMm),
    margin: (x: mm(g.marginMm), top: mm(g.marginMm), bottom: mm(g.marginMm + m.footerMm)),
    footer: footer-body(m),
    footer-descent: 0mm,
  )
  set text(
    font: m.fonts,
    fallback: false,
    size: 14pt,
    lang: m.lang,
    region: m.region,
    dir: if m.dir == "rtl" { rtl } else { ltr },
    hyphenate: false,
    overhang: false,
  )
  set par(leading: 0.4em, spacing: 0pt)
  set block(spacing: 0pt)
  body
}

// Title band: one line at 22 to 14 pt; a very long title may take two lines at the small sizes.
#let title-band(m) = block(width: 100%, height: mm(m.geometry.titleMm), fit(
  (22pt, 18pt, 16pt, 14pt),
  mm(m.geometry.titleMm),
  s => text(size: s, weight: "bold", m.title),
  words: m.title.split(" "),
  weight: "bold",
))

// One card: symbol on top, label below (at most 2 lines), centred in the card box. Probes
// mark the top-left and bottom-right corners; `extra` goes on the top-left probe.
#let card(
  c,
  width: 100%,
  height: auto,
  symbol-mm: 30,
  inset-mm: 2,
  label-gap-mm: 2,
  label-mm: 14,
  sizes: (20pt, 16pt, 14pt, 12pt),
  stroke-pt: 1,
  extra: (:),
) = block(width: width, height: height, breakable: false, {
  place(top + left, mark("card-start", extra: extra))
  place(bottom + right, mark("card-end"))
  box(
    width: 100%,
    height: 100%,
    stroke: stroke-pt * 1pt + ink,
    outset: inside(stroke-pt),
    radius: 2mm,
    inset: mm(inset-mm),
    align(center + horizon, block(width: 100%, {
      align(center, image(c.image, width: mm(symbol-mm), height: mm(symbol-mm), fit: "contain"))
      if c.label != none {
        v(mm(label-gap-mm))
        fit(
          sizes,
          mm(label-mm),
          s => align(center, text(size: s, c.label)),
          words: c.label.split(" "),
          lines: 2,
          probe: "label",
        )
      }
    })),
  )
})

#let done-box = box(width: 12mm, height: 12mm, stroke: 1pt + ink, outset: inside(1), radius: 1mm, place(top, mark("done-box")))

// Dashed cut lines (cutLines option). The probe sits at the lowest point of the line.
#let cut-stroke = (paint: cut-paint, thickness: 0.5pt, dash: "dashed")
#let cut-line-v(length) = block(width: 0mm, height: length, {
  place(top, line(angle: 90deg, length: length, stroke: cut-stroke))
  place(bottom, mark("cut-line"))
})
#let cut-line-h(length) = block(width: length, height: 0mm, {
  place(top, line(length: length, stroke: cut-stroke))
  place(top, mark("cut-line"))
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
