# Typst layout, styling and elements

## Page
```typ
#set page(paper: "a4", margin: (x: 2.5cm, y: 2cm), numbering: "1", number-align: center)
#set page(columns: 2)                      // two-column page
#set page(header: align(right)[_Draft_], footer: context [#counter(page).display("1 / 1", both: true)])
#set page(flipped: true)                   // landscape
#pagebreak()   #pagebreak(weak: true)      // weak: no empty page
#page(fill: luma(245))[ ... ]              // one-off page with different settings (top level only)
```
Papers: `"a4"`, `"a5"`, `"us-letter"`, `"presentation-16-9"`. Margins: one length, `(x: , y: )`, or `(top:, bottom:, left:, right:)`.

## Text and paragraphs
```typ
#set text(font: "New Computer Modern", size: 11pt, lang: "vi", fill: black)
#set par(justify: true, leading: 0.65em, spacing: 1.2em, first-line-indent: 1.5em)
#text(fill: blue, weight: "bold", style: "italic", size: 14pt)[styled]
#strong[x] #emph[x] #underline[x] #overline[x] #strike[x] #highlight(fill: yellow)[x]
#smallcaps[x] #upper[x] #lower[x] #sub[2] #super[2]
```
`weight`: `"regular"`, `"medium"`, `"semibold"`, `"bold"`, or a number. Only the bundled fonts exist (see SKILL.md).

## Headings, lists
```typ
#set heading(numbering: "1.1")             // "1.", "I.", "a)", "A.1"
#show heading.where(level: 1): it => { pagebreak(weak: true); it }
#set list(marker: [•], indent: 0.8em)      #set enum(numbering: "1)")
#outline(title: "Contents", depth: 2)
```
Unnumbered heading: `#heading(numbering: none)[Preface]`.

## Boxes and alignment
```typ
#align(center)[x]   #align(right + bottom)[x]   #align(center + horizon)[x]
#block(fill: luma(245), inset: 10pt, radius: 4pt, stroke: 0.5pt + gray, width: 100%)[ ... ]
#box(fill: yellow, inset: (x: 3pt, y: 2pt), radius: 2pt)[inline box]
#rect(width: 100%, height: 2cm, fill: blue.lighten(80%))      #circle(radius: 1cm)      #line(length: 100%)
#pad(left: 1cm)[x]   #rotate(90deg)[x]   #scale(80%)[x]   #place(top + right, dx: -1cm, dy: 1cm)[x]
#grid(columns: (1fr, 1fr), gutter: 1em, [left], [right])
#stack(dir: ltr, spacing: 1em, [a], [b])   #columns(2, gutter: 1em)[ ... ]   #colbreak()
#v(1em)  #h(1fr)  #linebreak()  #parbreak()
```
Fill the line between items: `Name #box(width: 1fr, repeat[.]) 12`.

## Tables
```typ
#figure(
  table(
    columns: (auto, 1fr, 2cm),
    align: (left, center, right),          // or a function (x, y) => ...
    inset: 6pt,
    stroke: 0.5pt + gray,
    fill: (x, y) => if y == 0 { luma(230) },
    table.header([*Name*], [*Info*], [*Qty*]),
    [Apple], [Fruit], [3],
    table.cell(colspan: 2)[Spanning two columns], [5],
    table.hline(),
  ),
  caption: [Inventory.],
) <tab:stock>
```
- Cells are filled row by row; the number of cells must fit the column count (a ragged last row is padded).
- `columns: 3` means three equal auto columns; `(1fr, 2fr)` proportional; `auto` fits content.
- `table.header(...)` repeats on every page; `table.footer(...)` exists too.
- For rows from data: `..data.flatten().map(c => [#c])` (spread with `..`).

## Images and figures
```typ
#image("img/photo.jpg", width: 60%)        // also height:, fit: "cover" | "contain" | "stretch"
#figure(image("a.svg", width: 70%), caption: [Caption text.], supplement: [Fig.]) <fig:a>
#figure(raw(lang: "py", "print(1)"), caption: [Code.])
```
Reference as `@fig:a`. Side-by-side: put two `image`s in a `#grid`. Wide image: use `width: 100%`.

## Colors and strokes
`red blue green orange purple yellow gray black white aqua teal navy maroon`, `rgb("#aabbcc")`, `luma(200)`, `color.mix(red, blue)`, `c.lighten(40%)`, `c.darken(20%)`, `c.transparentize(50%)`. Stroke: `1pt + red`, `(paint: red, thickness: 1pt, dash: "dashed")`.

## Bibliography and citations
```typ
#bibliography("refs.bib", title: "References", style: "ieee")   // also "apa", "chicago-author-date", "harvard-cite-them-right", ...
As shown in @knuth84 and @a @b, or #cite(<knuth84>, form: "prose").
```
`refs.bib` (BibTeX) or Hayagriva `refs.yml` must exist in the project. A cited key missing from it gives "key does not exist in the bibliography".

## Footnotes, quotes, raw, links
`#footnote[Note.]`, `#quote(block: true, attribution: [Author])[Text]`, ```` ```rust fn main() {} ``` ````, `#raw("x = 1", lang: "py")`, `#link("mailto:a@b.c")[mail]`, `#link(<label>)[go to]`.

## Title page / common patterns
```typ
#page(numbering: none)[
  #align(center + horizon)[
    #text(24pt, weight: "bold")[Title] \
    #v(1em) Author \ #datetime.today().display("[day]/[month]/[year]")
  ]
]
#counter(page).update(1)       // restart numbering after the title page
```
Reusable layout -> put functions in a file and `#import` them (see references/scripting.md).
