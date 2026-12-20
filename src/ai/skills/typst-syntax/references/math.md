# Typst math

Math lives between `$`. Inline: `$x^2$` (no space after the opening `$`). Block (display): `$ x^2 $` (a space/newline after the opening `$` and before the closing `$`).

## The #1 rule: words are identifiers

In math, a run of two or more letters is a **name** (variable, function or symbol), not letters multiplied. Single letters are variables.

- `$ab$` -> error "unknown variable: ab". Write `$a b$` (implicit multiplication with a space) or `$a dot b$`.
- Plain text inside math must be in quotes: `$x "for all" y$`, `$"rate" = a/b$`.
- Greek and symbols are written by name without backslash: `alpha beta pi Sigma Omega`, `infinity` (or `oo`), `partial`, `nabla`, `forall`, `exists`, `in`, `subset`, `union`, `sect`, `times`, `dot`, `plus.minus`, `arrow.r`, `arrow.r.double` (`=>`), `->`, `<=`, `>=`, `!=`, `approx`, `dots.h`, `dots.v`, `dots.down`.
- Number sets: `RR NN ZZ QQ CC`. Blackboard `bb(A)`, calligraphic `cal(L)`, fraktur `frak(g)`, bold `bold(x)`, upright `upright(d)`.
- Unicode characters may be typed directly (`α ≤ ∞`).

## Structure

| Write | Meaning |
|---|---|
| `a/b`, `(a+b)/(c+d)` | fraction (outer parentheses of numerator/denominator are dropped) |
| `x^2`, `x_i`, `x_(i+1)`, `x^(n+1)` | superscript/subscript; use `( )` for more than one token |
| `x_"max"` | text subscript |
| `sqrt(x)`, `root(3, x)` | roots |
| `sum_(i=1)^n a_i`, `product_(k=1)^n`, `integral_a^b f(x) dif x`, `lim_(x -> 0)` | big operators; `dif` is the differential d |
| `abs(x)`, `norm(v)`, `floor(x)`, `ceil(x)`, `binom(n, k)` | delimiters/functions |
| `vec(1, 2, 3)`, `mat(1, 2; 3, 4)` | column vector, matrix (`;` separates rows) |
| `mat(delim: "[", 1, 0; 0, 1)` | named argument for brackets |
| `cases(x "if" y > 0, 0 "otherwise")` | piecewise (comma-separated branches) |
| `hat(x)`, `tilde(x)`, `overline(x)`, `arrow(v)`, `dot(x)`, `ddot(x)` | accents |
| `op("rank")`, `sin`, `cos`, `log`, `ln`, `max`, `min`, `det`, `exp` | operators (built-ins need no quotes) |
| `lr(( x ))`, `lr(angle.l x angle.r)` | force delimiter scaling |
| `x &= y + z \ &= w` | aligned lines: `&` aligns, `\` ends a line (block math) |
| `a space b`, `a quad b` | spacing |

## Numbering and references

```typ
#set math.equation(numbering: "(1)")
$ E = m c^2 $ <eq:einstein>
See @eq:einstein.
```

## Frequent mistakes

- LaTeX syntax: `\frac`, `\sum`, `\left(`, `\begin{align}` do not exist. Use `/`, `sum`, plain `( )` (they auto-scale), and `&`/`\` for alignment.
- `{ }` does not group in math; use `( )`. To show literal parentheses where grouping would remove them, escape: `\(`.
- Calling a function with text argument: `upright("d")` (string in quotes), not `upright(d)` unless `d` is meant as the variable.
- Code inside math needs `#`: `$ #calc.pow(2, 8) $`; but math functions need no `#`.
- A stray `$` in text needs `\$`.
- Multi-line block equations need `\` at the end of each line except the last.
