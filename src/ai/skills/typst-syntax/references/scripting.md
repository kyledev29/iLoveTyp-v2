# Typst scripting

## Embedding code
`#expr` in markup; no `#` once already in code (`{ }` or arguments). A `{ }` code block returns the joined values of its statements; use `[ ]` to produce content.

```typ
#let name = "Ada"
#let double(x) = x * 2
Hello #name, twice 4 is #double(4).
#{
  let total = 0
  for n in range(1, 4) { total += n }
  [Total: #total]
}
```

## Types and literals
`none`, `auto`, `true`/`false`, integers `3`, floats `1.5`, strings `"text"`, content `[text]`, lengths `12pt` `1.5em` `2cm` `3mm` `1in`, ratios `50%`, fractions `1fr`, angles `90deg`, colors `red` `blue` `rgb("#1e90ff")` `luma(230)`, arrays `(1, 2, 3)` (one element: `(1,)`; empty: `()`), dictionaries `(a: 1, b: 2)` (empty: `(:)`). Types are strict: `"a" + 1` errors; use `str(1)`. Lengths and relative lengths add (`1em + 2pt`, `100% - 2cm`).

## Functions
```typ
#let note(body, color: blue) = block(fill: color.lighten(80%), inset: 8pt, radius: 3pt, body)
#note[Plain note]
#note(color: red)[Warning]
#let sum(..nums) = nums.pos().sum()
#let f = (x, y) => x + y
```
- Parameters with defaults are named; others positional. `..args` collects the rest (`args.pos()`, `args.named()`).
- The last expression is the return value. `return` works in `{ }` blocks.
- `f.with(a: 1)` pre-fills arguments.
- Variables from outside a function are **read-only** inside it ("variables from outside the function are read-only"); return a new value instead, or use `state`.

## Control flow
```typ
#if x > 3 [big] else if x > 1 [medium] else [small]     // markup: keep `else` on the same line as `]`
#for item in ("a", "b") [- #item]
#for (i, item) in items.enumerate() [#(i + 1). #item \ ]
#for (key, value) in (a: 1, b: 2) [#key: #value \ ]
#while n > 0 { n -= 1 }
#let (a, b) = (1, 2)
```
Operators: `+ - * /`, `==  !=  <  <=  >  >=`, `and  or  not`, `in`, `not in`, `+=  -=  *=  /=`. No `&&`, `||`, `!`, `++`, `%` (use `calc.rem(a, b)`), `//` is a comment (use `calc.quo(a, b)`).

## Collections
- Array: `.len() .first() .last() .at(i) .push(x) .pop() .slice(a, b) .contains(x) .map(f) .filter(f) .fold(init, f) .join(sep) .sorted() .rev() .enumerate() .zip(other) .sum() .dedup()`.
- Dictionary: `.at("k")` (error if missing; `.at("k", default: v)`), `.keys() .values() .pairs() .len()`; update with `d.k = v` inside code.
- String: `.len() .split(",") .contains("x") .replace("a", "b") .trim() .starts-with("x") .at(i) .first() .last()`, `upper(s)`, `lower(s)`; regex via `regex("...")`.
- `range(5)` -> 0..4, `range(2, 8, step: 2)`.
- Numbers: `calc.floor calc.ceil calc.round(x, digits: 2) calc.min calc.max calc.pow calc.sqrt calc.abs calc.rem calc.quo`, constants `calc.pi`.

## Context, counters, state
Anything that depends on position/styles must run inside `context`:
```typ
#context counter(heading).get()
#context text.size
#context [Page #counter(page).display() of #counter(page).final().first()]
#let hits = state("hits", 0)
#hits.update(n => n + 1)
#context hits.get()
```
`locate` and `style` are removed in current Typst; use `context`. Using `counter(...).get()` outside `context` fails with "can only be used when context is known".
"layout did not converge" warnings come from state/counter values that keep changing; make updates idempotent.

## Files and data
```typ
#import "lib.typ": helper, theme      // definitions from another project file
#import "lib.typ" as lib              // lib.helper(...)
#include "chapter1.typ"               // content of another file
#let data = json("data.json")         // also csv("x.csv"), yaml(...), toml(...), xml(...), read("x.txt")
#for row in csv("scores.csv").slice(1) [#row.at(0): #row.at(1) \ ]
```
Only files that exist in the project can be read.

## Show-rule templates
```typ
// template.typ
#let conf(title: none, body) = {
  set document(title: title)
  set page(paper: "a4")
  set text(size: 11pt)
  align(center, text(18pt, weight: "bold", title))
  body
}
// main.typ
#import "template.typ": conf
#show: conf.with(title: "My Paper")
= Intro
```
