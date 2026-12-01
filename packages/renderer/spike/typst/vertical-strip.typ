// S-14 spike: vertical-strip on A4, Typst half. Reads the shared render model
// (spike/model.ts) from sys.inputs; symbol images come from /assets/.
#let m = json(bytes(sys.inputs.model))
#let d = json(bytes(sys.inputs.date))
#let ink = rgb("#333333")

#set document(
  title: m.title,
  date: datetime(year: d.year, month: d.month, day: d.day, hour: d.hour, minute: d.minute, second: d.second),
)
#set page(
  width: m.paper.widthMm * 1mm,
  height: m.paper.heightMm * 1mm,
  margin: (x: m.marginMm * 1mm, top: m.marginMm * 1mm, bottom: m.marginMm * 1mm + 6mm),
  footer: align(center, text(size: 7pt, m.footer)),
  footer-descent: 2mm,
)
#set text(font: "Noto Sans", size: 14pt, lang: m.locale.split("-").at(0))
#set par(leading: 0.4em)

#let card(step) = box(
  width: 100%,
  height: 34mm,
  stroke: 1pt + ink,
  radius: 2mm,
  inset: 2mm,
  grid(
    columns: (30mm, 1fr),
    column-gutter: 5mm,
    align: (center + horizon, start + horizon),
    image("/assets/" + step.image, width: 30mm, height: 30mm),
    text(size: 20pt, step.label),
  ),
)

#let strip-row(step) = grid(
  columns: (16mm, 1fr, 16mm),
  column-gutter: 3mm,
  align: horizon,
  if m.options.showTimes and step.time != none { align(end, step.time) },
  card(step),
  if m.options.doneBox { align(center, box(width: 12mm, height: 12mm, stroke: 1pt + ink, radius: 1mm)) },
)

#block(below: 4mm, text(size: 22pt, weight: "bold", m.title))
#for (i, step) in m.steps.enumerate() {
  if i > 0 {
    if m.options.cutLines {
      block(above: 1.5mm, below: 1.5mm, line(length: 100%, stroke: (paint: rgb("#888888"), thickness: 0.5pt, dash: "dashed")))
    } else {
      v(3mm)
    }
  }
  block(above: 0mm, below: 0mm, breakable: false, strip-row(step))
}
