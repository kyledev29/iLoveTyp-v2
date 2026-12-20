/** The few CSS properties that carry meaning for the converter; everything else (colours, fonts, sizes, widths …) is dropped. */
export type Decls = Record<string, string>;

export const WANTED = ["font-weight", "font-style", "text-decoration", "text-decoration-line", "vertical-align", "display", "text-align", "mso-list", "mso-hide"];

/** The wanted declarations of a style attribute or a rule body, with lower-cased values. */
export function parseDecls(text: string): Decls {
  const out: Decls = {};
  for (const part of text.split(";")) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const k = part.slice(0, i).trim().toLowerCase();
    if (WANTED.includes(k)) out[k] = part.slice(i + 1).replace(/!important/i, "").trim().toLowerCase();
  }
  return out;
}

export const isBold = (v: string) => /^(bold|bolder|[6-9]00)$/.test(v);
export const isItalic = (v: string) => /^(italic|oblique)/.test(v);
export const hasDecoration = (v: string) => /underline|line-through/.test(v);

export interface Compact {
  style: string;
  /** Does the element itself make its content bold / italic / underlined or struck through? */
  bold: boolean; italic: boolean; deco: boolean;
}

/**
 * A style attribute cut down to what can still change the result. Values that cannot (`vertical-align:bottom`,
 * `display:block`, `text-align:justify` …) are dropped too. `font-weight:400`, `font-style:normal` and
 * `text-decoration:none` only matter to cancel something inherited, so they are dropped when `ctx` says nothing above
 * is bold / italic / decorated (and the element has no such meaning of its own, like <b> or <th>).
 */
export function compactStyle(text: string, own: { bold: boolean; italic: boolean; deco: boolean }, ctx: { bold: boolean; italic: boolean; deco: boolean }): Compact {
  const d = parseDecls(text);
  const out: string[] = [];
  const clean = (v: string) => v.replace(/[<>"'&]/g, "").slice(0, 60);
  const fw = d["font-weight"], fs = d["font-style"];
  const dec = d["text-decoration-line"] ?? d["text-decoration"] ?? "";

  const bold = fw ? isBold(fw) : own.bold;
  const italic = fs ? isItalic(fs) : own.italic;
  const deco = d["text-decoration-line"] || d["text-decoration"] ? (hasDecoration(dec) ? true : /none/.test(dec) ? false : own.deco) : own.deco;

  if (fw && (bold || own.bold || ctx.bold)) out.push(`font-weight:${clean(fw)}`);
  if (fs && /^(italic|oblique|normal)/.test(fs) && (italic || own.italic || ctx.italic)) out.push(`font-style:${clean(fs)}`);
  for (const k of ["text-decoration-line", "text-decoration"]) {
    const v = d[k] ?? "";
    if (/underline|line-through|none/.test(v) && (hasDecoration(v) || own.deco || ctx.deco)) out.push(`${k}:${clean(v)}`);
  }
  if (/^(super|sub)$/.test(d["vertical-align"] ?? "")) out.push(`vertical-align:${d["vertical-align"]}`);
  if (d.display === "none") out.push("display:none");
  if (/^(left|right|center)$/.test(d["text-align"] ?? "")) out.push(`text-align:${d["text-align"]}`);
  if (d["mso-list"]) out.push(`mso-list:${clean(d["mso-list"])}`);
  if (/^all/.test(d["mso-hide"] ?? "")) out.push("mso-hide:all");
  return { style: out.join(";"), bold, italic, deco };
}
