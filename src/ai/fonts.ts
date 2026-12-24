import { BUNDLED_FONTS } from "../compiler/fonts";

/** The fonts the compiler has, described from the files that are loaded (so the list cannot drift from reality). */
export interface FontFamily { family: string; styles: string[]; note: string }

const FAMILIES = [
  { prefix: "LibertinusSerif", family: "Libertinus Serif", note: "Typst's default text font; Latin letters including Vietnamese" },
  { prefix: "NewCMMath", family: "New Computer Modern Math", note: "the math font (used for equations by default)" },
  { prefix: "NewCM10", family: "New Computer Modern", note: "the Computer Modern look of LaTeX; Latin letters" },
  { prefix: "DejaVuSansMono", family: "DejaVu Sans Mono", note: "monospace; the default for code (raw text)" },
];
const ORDER = ["regular", "book", "italic", "oblique", "semibold", "semibold italic", "bold", "bold italic", "bold oblique"];

function styleOf(file: string, prefix: string): string {
  const raw = file.slice(prefix.length).replace(/^-/, "").replace(/\.[a-z0-9]+$/i, "");
  return raw ? raw.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase() : "regular";
}

export function describeFonts(files: readonly string[] = BUNDLED_FONTS): FontFamily[] {
  const out = new Map<string, FontFamily>();
  for (const file of files) {
    const known = FAMILIES.find((f) => file.startsWith(f.prefix));
    const family = known?.family ?? file.replace(/\.[a-z0-9]+$/i, "");
    const entry = out.get(family) ?? out.set(family, { family, styles: [], note: known?.note ?? "" }).get(family)!;
    entry.styles.push(known ? styleOf(file, known.prefix) : "regular");
  }
  const rank = (s: string) => { const i = ORDER.indexOf(s); return i === -1 ? 99 : i; };
  for (const f of out.values()) f.styles.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return [...out.values()];
}

/** What `list_fonts` returns. */
export function formatFonts(families: FontFamily[], query = ""): string {
  const q = query.trim().toLowerCase();
  const shown = families.filter((f) => !q || f.family.toLowerCase().includes(q));
  const lines = shown.map((f) => `${f.family} — ${f.styles.join(", ")}${f.note ? `  [${f.note}]` : ""}`);
  if (!lines.length) lines.push(`No installed font matches "${query}".`);
  lines.push("", "Only these families are installed. Any other family in `font:` falls back to a default with an \"unknown font family\" warning, and fonts cannot be added to a project.");
  return lines.join("\n");
}
