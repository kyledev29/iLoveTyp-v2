---
name: typst-syntax
description: >
  Typst document authoring skill. Use when creating, editing, formatting or
  debugging Typst documents (.typ): markup, math, #set/#show rules, scripting,
  tables, figures, packages, page layout. Prevents LaTeX/Markdown habits that
  do not compile in Typst.
license: MIT
metadata:
  author: iLoveTyp
  version: "1.0.0"
  auto-load: "debug,generate,chat"
---

# Typst Authoring

Typst is a markup-based typesetting system. Write Typst, **not** LaTeX and not Markdown: there are no `\command{}` macros, no `\begin{}` environments, no `**bold**`, no `# Heading`.

More detail on demand (`read_skill` with `file`):
`references/math.md` (equations), `references/scripting.md` (variables, functions, loops, context, data), `references/layout.md` (page, text, tables, figures, bibliography, templates).

## 1. Three modes

| Mode | Where | Switch |
|---|---|---|
| **Markup** | top level of a file and inside `[ ... ]` | default |
| **Code** | after `#`, inside `{ ... }` and inside `( ... )` call arguments | `#` from markup |
| **Math** | between `$ ... $` | `$` |

- In markup, code starts with `#`: `#let x = 3`, `#x`, `#strong[text]`, `#image("a.png")`.
- Once in code mode (`{ ... }`, arguments) write expressions **without** `#`. A `#` there is an error ("the character `#` is not valid in code").
- `[ ... ]` is a **content block** (switches back to markup). `{ ... }` is a **code block**. `( ... )` groups or holds arguments/array/dictionary.
- Strings use **double quotes** only: `"text"`. Single quotes are not strings.
- Comments: `// line` and `/* block */`.

## 2. Markup cheat sheet

| Write | Result |
|---|---|
| `= Title`, `== Section`, `=== Sub` | headings (a space after `=` is required) |
| `*bold*`, `_italic_` | strong, emphasis |
| `` `code` `` and ```` ```py ... ``` ```` | raw text / code block |
| `- item` | bullet list (indent to nest) |
| `+ item` | numbered list |
| `/ Term: description` | term list |
| `https://example.com` | auto link |
| `#link("https://x.org")[text]` | link with text |
| `<name>` after an element | label |
| `@name` | reference to a label (or bibliography key) |
| `\` at line end | line break |
| `~` | non-breaking space |
| `--`, `---`, `...` | en dash, em dash, ellipsis |
| `$x^2$`, `$ x^2 $` | inline math, block math (spaces make it a block) |
| blank line | new paragraph |
| `#footnote[text]` | footnote |

Smart quotes are automatic: write plain `"` and `'`.

## 3. Characters that need escaping (very common bug source)

In ordinary text, put a backslash before: `\#`  `\$`  `\*`  `\_`  `\@`  `\<`  `\``  `\\`  `\/`  `\~`.

- `$` starts math: a price must be written `\$5`.
- `@word` is a **reference**: an e-mail address `me@site.com` must be `me\@site.com` (otherwise "label does not exist").
- `<text>` can be a label: write `\<` when you mean a literal "<".
- A line starting with `-`, `+`, `/` or `=` followed by a space becomes a list/term/heading: escape it (`\-`) if you want the character.
- `#` followed by a letter calls code: write `\#hashtag`.
- Unbalanced `*`, `_`, `[`, `]`, `$`, `` ` `` give "unclosed delimiter".

## 4. Calling functions

```typ
#text(fill: red, weight: "bold")[Warning]      // named args, then a trailing content block
#image("figures/plot.png", width: 70%)
#figure(image("a.png"), caption: [A picture.]) <fig:a>
#align(center)[Centered text]
```

- Arguments: positional first, then `name: value`, separated by commas.
- `[content]` after the closing `)` is an extra **last positional argument**.
- In markup an expression after `#` stops at the first thing that cannot continue it. Operators do not continue: `#a + b` prints `a` then "+ b". Use `#(a + b)`.
- Field access and method calls do continue: `#counter(page).display()`, `#arr.len()`.
- A function with no arguments still needs `()`: `#pagebreak()`, `#lorem(30)`.

## 5. Set rules and show rules

`#set` changes defaults for everything **after it** in the current scope (file or `[ ]`/`{ }` block). Only arguments marked "settable" in the docs can be set.

```typ
#set page(paper: "a4", margin: 2.5cm, numbering: "1")
#set text(font: "New Computer Modern", size: 11pt, lang: "en")
#set par(justify: true, leading: 0.65em, first-line-indent: 1.5em)
#set heading(numbering: "1.1")
#set list(indent: 1em)
```

`#show` rewrites how elements look:

```typ
#show heading.where(level: 1): set text(size: 18pt)      // restyle with a set rule
#show heading: it => block(above: 1.4em, below: 1em, it) // full replacement; `it` is the element
#show "Typst": strong                                    // text -> element
#show link: underline
#show: template.with(title: "My paper")                  // apply a template function to the REST of the file
```

Inside a `show` function that re-creates the same element, avoid infinite recursion: wrap `it.body` carefully or use a `set` rule instead.
`#set page(...)` is only allowed at the top level of a file/page, not inside boxes or blocks.

## 5b. Fonts in this app

Only these font families are installed: **Libertinus Serif** (default text), **New Computer Modern**, **New Computer Modern Math**, **DejaVu Sans Mono** (code). Any other `font:` produces an "unknown font family" warning and falls back. Vietnamese and other Latin diacritics work with the bundled fonts; set `lang: "vi"` for correct hyphenation and quotes.

## 6. Document skeleton

```typ
#set document(title: "Report", author: "Name")
#set page(paper: "a4", margin: (x: 2.5cm, y: 2.5cm), numbering: "1")
#set text(size: 11pt, lang: "en")
#set par(justify: true)
#set heading(numbering: "1.")

#align(center)[
  #text(size: 20pt, weight: "bold")[Title]\
  Author · #datetime.today().display()
]

#outline()

= Introduction
Text with *bold*, _italic_, a reference to @fig:plot and math $a^2 + b^2 = c^2$.

#figure(
  image("plot.png", width: 80%),
  caption: [A plot.],
) <fig:plot>
```

## 7. Common elements

- **Image**: `#image("path.png", width: 50%)`. Supported: PNG, JPEG, GIF, SVG (recent versions also WebP). The path is relative to the current file; `"/a/b.png"` is relative to the project root. The file must exist in the project ("file not found" otherwise).
- **Figure**: `#figure(content, caption: [..])`; add a label right after it to reference it. Tables get "Table", images get "Figure" automatically.
- **Table**: `#table(columns: (1fr, auto), [A], [B], [1], [2])`. Cells are `[content]` arguments, filled row by row. Header: `table.header([A], [B])`. See `references/layout.md`.
- **Labels and references**: `= Intro <intro>` then `@intro`. Referencing a heading/equation/figure needs numbering (`#set heading(numbering: "1.")`, `#set math.equation(numbering: "(1)")`).
- **Bibliography**: `#bibliography("refs.bib")` once; cite with `@key` or `#cite(<key>)`. The `.bib`/`.yml` file must be in the project.
- **Table of contents**: `#outline()`. **Page break**: `#pagebreak()`. **Spacing**: `#v(1em)`, `#h(1em)`.
- **Lists in code**: `#for x in range(3) [- item #x]` (note the space before `-`).
- **Include another file**: `#include "chapter1.typ"` (content) or `#import "lib.typ": helper` (definitions).

## 8. Packages and imports

```typ
#import "@preview/cetz:0.3.4": canvas, draw
#import "@preview/tablex:0.0.9": *
```

- Format: `"@preview/<name>:<major.minor.patch>"` with an **exact existing version**. A wrong or non-existent version fails with a package error. Look versions up with `search_packages`.
- `: *` imports all public names; otherwise list names. `#import "x.typ"` binds the module name `x`.
- Packages are downloaded at compile time; offline they only work if already installed.

## 9. LaTeX/Markdown habits that fail in Typst

| You might write | Typst |
|---|---|
| `\section{A}`, `# A` | `= A` |
| `\textbf{x}`, `**x**` | `*x*` or `#strong[x]` |
| `\textit{x}`, `*x*`(md italic) | `_x_` or `#emph[x]` |
| `\begin{itemize}\item a` | `- a` |
| `\begin{enumerate}` | `+ a` (or `1. a`) |
| `\includegraphics{f}` | `#image("f.png")` |
| `\label{x}` / `\ref{x}` / `\cite{k}` | `<x>` / `@x` / `@k` |
| `\frac{a}{b}`, `\sqrt{x}`, `\alpha` | `a/b`, `sqrt(x)`, `alpha` (inside `$ $`, no backslash) |
| `$$ ... $$` | `$ ... $` (spaces inside) |
| `{}` for grouping in math | `( )` |
| `&&`, `\|\|`, `!` in code | `and`, `or`, `not` |
| `"a" + 5` | `"a" + str(5)` (types are strict) |
| `${var}` / f-strings | `#var` in markup, `str(var)` in code |
| `else` on a new line in markup | keep `] else [` on the same line |
| `integer // integer` | `calc.quo(a, b)` (`//` starts a comment) |

Other rules: names are case-sensitive; kebab-case is allowed in identifiers (`my-var`, `first-line-indent`), so `a-b` without spaces is one name, write `a - b`. A variable must be defined **before** use. `#let` bindings and `#set`/`#show` rules inside a `[ ]` or `{ }` block are scoped to that block.

## 10. Working method

1. Make the smallest change that fixes or implements the request; keep the user's wording and language.
2. Prefer built-in features over packages. Use a package only when it clearly saves effort and its version is verified.
3. After editing, run `compile` and read the diagnostics. Fix the **first** error first: later ones are often consequences.
