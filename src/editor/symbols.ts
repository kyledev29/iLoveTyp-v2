/** Characters offered in Insert → Symbols. They are inserted as plain Unicode, which both Typst and Markdown accept. */
export interface Sym { c: string; name: string }
export interface SymbolGroup { id: "punct" | "greek" | "math" | "arrows" | "currency" | "misc"; symbols: Sym[] }

const s = (c: string, name: string): Sym => ({ c, name });

export const SYMBOL_GROUPS: SymbolGroup[] = [
  { id: "punct", symbols: [
    s("–", "en dash"), s("—", "em dash"), s("…", "ellipsis"), s("“", "left double quote"), s("”", "right double quote"), s("‘", "left single quote"), s("’", "right single quote"),
    s("«", "left guillemet"), s("»", "right guillemet"), s("„", "low double quote"), s("•", "bullet"), s("·", "middle dot"), s("§", "section"), s("¶", "paragraph"),
    s("†", "dagger"), s("‡", "double dagger"), s("©", "copyright"), s("®", "registered"), s("™", "trademark"), s("°", "degree"), s("′", "prime"), s("″", "double prime"),
    s("¿", "inverted question mark"), s("¡", "inverted exclamation mark"), s("№", "numero"), s("‰", "per mille"),
  ] },
  { id: "greek", symbols: [
    ..."αβγδεζηθικλμνξοπρστυφχψω".split("").map((c, i) => s(c, ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega"][i])),
    ..."ΓΔΘΛΞΠΣΦΨΩ".split("").map((c, i) => s(c, "capital " + ["gamma", "delta", "theta", "lambda", "xi", "pi", "sigma", "phi", "psi", "omega"][i])),
  ] },
  { id: "math", symbols: [
    s("±", "plus-minus"), s("∓", "minus-plus"), s("×", "times"), s("÷", "divide"), s("·", "dot"), s("∗", "asterisk operator"), s("√", "square root"), s("∛", "cube root"),
    s("∞", "infinity"), s("∂", "partial"), s("∇", "nabla"), s("∫", "integral"), s("∬", "double integral"), s("∮", "contour integral"), s("∑", "sum"), s("∏", "product"),
    s("≠", "not equal"), s("≈", "approx"), s("≡", "identical"), s("≅", "congruent"), s("∼", "tilde"), s("∝", "proportional"), s("≤", "less or equal"), s("≥", "greater or equal"),
    s("≪", "much less"), s("≫", "much greater"), s("∈", "element of"), s("∉", "not element of"), s("⊂", "subset"), s("⊆", "subset or equal"), s("⊃", "superset"), s("⊇", "superset or equal"),
    s("∪", "union"), s("∩", "intersection"), s("∅", "empty set"), s("∀", "for all"), s("∃", "exists"), s("∄", "not exists"), s("¬", "not"), s("∧", "and"), s("∨", "or"),
    s("⊕", "circled plus"), s("⊗", "circled times"), s("⊥", "perpendicular"), s("∥", "parallel"), s("∠", "angle"), s("∴", "therefore"), s("∵", "because"),
    s("ℕ", "natural numbers"), s("ℤ", "integers"), s("ℚ", "rationals"), s("ℝ", "reals"), s("ℂ", "complex"), s("ℏ", "h bar"), s("ℓ", "script l"),
    s("½", "one half"), s("⅓", "one third"), s("¼", "one quarter"), s("¾", "three quarters"), s("²", "superscript 2"), s("³", "superscript 3"), s("ⁿ", "superscript n"),
  ] },
  { id: "arrows", symbols: [
    s("←", "left arrow"), s("→", "right arrow"), s("↑", "up arrow"), s("↓", "down arrow"), s("↔", "left-right arrow"), s("↕", "up-down arrow"),
    s("⇐", "double left arrow"), s("⇒", "double right arrow"), s("⇔", "double left-right arrow"), s("⇑", "double up arrow"), s("⇓", "double down arrow"),
    s("↦", "maps to"), s("↩", "return left"), s("↪", "hook right"), s("⟵", "long left arrow"), s("⟶", "long right arrow"), s("⟷", "long left-right arrow"),
    s("⟹", "long double right arrow"), s("⟺", "long double left-right arrow"), s("↗", "north-east arrow"), s("↘", "south-east arrow"), s("↙", "south-west arrow"), s("↖", "north-west arrow"),
  ] },
  { id: "currency", symbols: [
    s("€", "euro"), s("£", "pound"), s("¥", "yen"), s("¢", "cent"), s("₫", "dong"), s("₹", "rupee"), s("₩", "won"), s("₽", "ruble"), s("₿", "bitcoin"), s("¤", "currency sign"),
  ] },
  { id: "misc", symbols: [
    s("✓", "check mark"), s("✔", "heavy check mark"), s("✗", "ballot x"), s("✘", "heavy ballot x"), s("★", "black star"), s("☆", "white star"), s("♥", "heart"), s("♦", "diamond"),
    s("♠", "spade"), s("♣", "club"), s("☐", "empty box"), s("☑", "checked box"), s("☒", "crossed box"), s("●", "black circle"), s("○", "white circle"), s("■", "black square"),
    s("□", "white square"), s("▲", "up triangle"), s("▼", "down triangle"), s("◆", "black diamond"), s("♪", "eighth note"), s("♫", "beamed notes"), s("☀", "sun"), s("☂", "umbrella"),
    s("☎", "telephone"), s("✉", "envelope"), s("✂", "scissors"), s("⚠", "warning"), s("℃", "degree celsius"), s("℉", "degree fahrenheit"), s("Å", "angstrom"), s("µ", "micro"),
  ] },
];

/** Symbols whose name or character contains `q` (case-insensitive), across every group. */
export function searchSymbols(q: string): Sym[] {
  const n = q.trim().toLowerCase();
  if (!n) return [];
  const seen = new Set<string>(), out: Sym[] = [];
  for (const g of SYMBOL_GROUPS) for (const x of g.symbols) if (!seen.has(x.c) && (x.c === q.trim() || x.name.includes(n))) { seen.add(x.c); out.push(x); }
  return out;
}
