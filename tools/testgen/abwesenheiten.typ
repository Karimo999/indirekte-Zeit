// Nachbau der Abwesenheitsliste eines Klienten aus Kilanka (Klient -> Abwesenheiten -> Drucken)
#let doc = json(sys.inputs.at("data", default: "data.json"))
#set page(paper: "a4", margin: 1cm)
#set text(font: "Lato", size: 10pt, lang: "de", weight: "light")
#let kopf(t) = table.cell(fill: rgb("#d3d3d3"), text(weight: "semibold", t))
#for (i, l) in doc.listen.enumerate() {
  if i > 0 { pagebreak() }
  grid(columns: (1fr, auto), text(size: 12pt, weight: "regular", l.name), text(size: 12pt, weight: "regular", l.zeitraum))
  v(2pt)
  text(size: 12pt, weight: "regular")[Abwesenheiten]
  table(
    columns: (64.6pt, 64.6pt, 32.3pt, 107.7pt, 1fr),
    stroke: 0.5pt,
    inset: 5pt,
    table.header(kopf[Von], kopf[Bis], kopf[Tage], kopf[Grund], kopf[Kommentar]),
    ..l.zeilen.map(z => z.map(x => [#x])).flatten(),
  )
}
