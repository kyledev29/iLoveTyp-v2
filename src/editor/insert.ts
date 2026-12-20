import type { FmtLang } from "./format";

/* Pure builders for the markup the Insert menu and the toolbar put into the document (kept apart from CodeMirror so they can be tested). */

/** Text inside Typst content brackets `[...]`: every character with a meaning in markup is escaped. */
export const escTypst = (s: string) => s.replace(/\r?\n/g, " ").replace(/[\\#$*_`@<>[\]~]/g, "\\$&");
/** A Typst string literal's content. */
export const typstString = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
/** Link text / alt text in Markdown. */
export const escMd = (s: string) => s.replace(/\r?\n/g, " ").replace(/[\\[\]]/g, "\\$&");
/** A Markdown link destination: the angle-bracket form is needed as soon as there are spaces or parentheses. */
export const mdDest = (u: string) => (/[\s()<>]/.test(u) ? `<${u.replace(/[<>]/g, (c) => encodeURIComponent(c))}>` : u);

export interface ImageOpts { width?: string; caption?: string }

/** `src` is a project path (relative to the open file) or an address. Width is a percentage such as "50%" or empty for the original size. */
export function imageMarkup(lang: FmtLang, src: string, { width = "", caption = "" }: ImageOpts = {}): string {
  const cap = caption.trim();
  if (lang === "typst") {
    const img = `image("${typstString(src)}"${width ? `, width: ${width}` : ""})`;
    return cap ? `#figure(${img}, caption: [${escTypst(cap)}])` : `#${img}`;
  }
  if (width) {
    // Markdown has no size syntax; an HTML tag is the portable way.
    const dest = src.replace(/"/g, "&quot;");
    return `<img src="${dest}" alt="${cap.replace(/"/g, "&quot;")}" width="${width}">`;
  }
  return `![${escMd(cap)}](${mdDest(src)})`;
}

/** A table of `rows` × `cols` cells; with `header` the first row is the header. */
export function tableMarkup(lang: FmtLang, rows: number, cols: number, header: boolean): string {
  rows = Math.max(1, Math.min(rows, 100)); cols = Math.max(1, Math.min(cols, 26));
  const heads = Array.from({ length: cols }, (_, i) => `Header ${i + 1}`);
  if (lang === "typst") {
    const body = header ? rows - 1 : rows;
    const lines = ["#table(", `  columns: ${cols},`];
    if (header) lines.push(`  table.header(${heads.map((h) => `[${h}]`).join(", ")}),`);
    for (let r = 0; r < body; r++) lines.push(`  ${Array.from({ length: cols }, () => "[]").join(", ")},`);
    lines.push(")");
    return lines.join("\n");
  }
  // A GFM table always has a header row; without one it is left empty.
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const lines = [row(header ? heads : Array(cols).fill(" ")), row(Array(cols).fill("---"))];
  for (let r = 0; r < rows - (header ? 1 : 0); r++) lines.push(row(Array(cols).fill(" ")));
  return lines.join("\n");
}

/** Turns what was typed into an address: a bare domain gets https://, mail addresses get mailto:, anything with a scheme or `#` stays. */
export function normalizeUrl(raw: string): string {
  const u = raw.trim();
  if (!u || /^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith("#") || u.startsWith("/") || u.startsWith("./") || u.startsWith("../")) return u;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(u)) return `mailto:${u}`;
  return `https://${u}`;
}

export function linkMarkup(lang: FmtLang, target: string, text: string): string {
  const label = text.trim() || target;
  return lang === "typst" ? `#link("${typstString(target)}")[${escTypst(label)}]` : `[${escMd(label)}](${mdDest(target)})`;
}

export const ruleMarkup = (lang: FmtLang) => (lang === "typst" ? "#line(length: 100%)" : "---");
export const codeBlockMarkup = (selected: string) => "```\n" + selected + "\n```";
