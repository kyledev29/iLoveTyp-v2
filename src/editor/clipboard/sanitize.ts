import { compactStyle, parseDecls } from "./css";

/*
 * Clipboard HTML is mostly noise: Excel's class attribute alone can run to several KB, Docs and Word put a long style on
 * every span, and every tag carries ids, data-* attributes, directions and roles. Building a DOM from all that is the
 * slow part (and a 9 KB text can arrive as 700 KB). This pass works on the string, before the DOM exists, and keeps only
 * what the converter reads: the tags, the style properties that mean something (bold, italic, …), the few attributes
 * that carry content (href, src, alt, colspan, rowspan, align, start) and the classes the page's own CSS refers to.
 */

/** Elements dropped together with their content. */
const DROP_WITH_CONTENT = /<(script|noscript|template|iframe|object|embed|svg|canvas|video|audio|select|datalist|textarea|map|title|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
/** Tags dropped on their own (their content, if any, stays). */
const DROP_TAGS = new Set(["meta", "link", "base", "col", "colgroup", "input", "source", "track", "param", "wbr", "button", "option", "optgroup"]);
/** Wrappers that mean nothing once their attributes are gone: removed, with their closing tag. */
const UNWRAP = new Set(["span", "font"]);

const TAG = /<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const LANG_CLASS = /^(language|lang|highlight-source)-/;

const esc = (v: string) => v.replace(/"/g, "&quot;");

const VOID = new Set(["br", "hr", "img", "meta", "link", "input", "col", "wbr", "area", "base", "param", "source", "track"]);
const OWN_BOLD = new Set(["b", "strong", "th"]);
const OWN_ITALIC = new Set(["i", "em", "cite", "dfn", "var"]);
const OWN_DECO = new Set(["u", "ins", "s", "strike", "del"]);

/**
 * What the document's own CSS can still say: the class names and the tag names that its rules with a meaningful property
 * (bold, italic, decoration, alignment …) mention. Anything else in a class attribute is noise.
 */
function cssTargets(css: string): { classes: Set<string>; tags: Set<string> } {
  const classes = new Set<string>(), tags = new Set<string>();
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!Object.keys(parseDecls(rule[2])).length) continue;
    for (const m of rule[1].matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) classes.add(m[1]);
    for (const sel of rule[1].split(",")) { const t = /^\s*([a-z][a-z0-9]*|\*)\s*$/i.exec(sel); if (t) tags.add(t[1].toLowerCase()); }
  }
  return { classes, tags };
}

interface Ancestry { bold: number; italic: number; deco: number }

function keptAttrs(tag: string, attrs: string, classes: Set<string>, anc: Ancestry, flags: { bold: boolean; italic: boolean; deco: boolean }): string {
  let out = "";
  for (const m of attrs.matchAll(ATTR)) {
    const name = m[1].toLowerCase(), value = m[2] ?? m[3] ?? m[4] ?? "";
    switch (name) {
      case "style": {
        const own = { bold: OWN_BOLD.has(tag), italic: OWN_ITALIC.has(tag), deco: OWN_DECO.has(tag) };
        const c = compactStyle(value, own, { bold: anc.bold > 0, italic: anc.italic > 0, deco: anc.deco > 0 });
        flags.bold = c.bold; flags.italic = c.italic; flags.deco = c.deco;
        if (c.style) out += ` style="${c.style}"`;
        break;
      }
      case "class": { const c = value.split(/\s+/).filter((t) => classes.has(t) || LANG_CLASS.test(t)).join(" "); if (c) out += ` class="${esc(c)}"`; break; }
      case "hidden": out += " hidden"; break;
      case "href": if (tag === "a") out += ` href="${esc(value)}"`; break;
      case "src": case "alt": if (tag === "img") out += ` ${name}="${esc(value)}"`; break;
      case "colspan": case "rowspan": case "align": if (tag === "td" || tag === "th") out += ` ${name}="${esc(value)}"`; break;
      case "start": if (tag === "ol") out += ` start="${esc(value)}"`; break;
    }
  }
  return out;
}

export function sanitizeHtml(html: string): { html: string; css: string } {
  // 1. The stylesheets come out first: their `<!-- … -->` wrappers must not be mistaken for comments.
  let css = "";
  html = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_, c: string) => { css += c + "\n"; return ""; });
  // 2. Comments (Office's conditional ones included), declarations and processing instructions.
  html = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<![^>]*>|<\?[^>]*>/g, "");
  // 3. Whole elements that carry nothing.
  html = html.replace(DROP_WITH_CONTENT, "");

  // 4. Every remaining tag, rewritten with only the attributes that matter. The open elements are followed, so that a
  //    `font-weight:400` is only kept where something above could be bold.
  const { classes, tags } = cssTargets(css);
  const unwrapped: Record<string, boolean[]> = { span: [], font: [] };
  const open: { tag: string; bold: boolean; italic: boolean; deco: boolean }[] = [];
  const anc: Ancestry = { bold: 0, italic: 0, deco: 0 };
  const pop = (tag: string) => {
    const at = open.map((o) => o.tag).lastIndexOf(tag);
    if (at < 0) return;
    for (const o of open.splice(at)) { if (o.bold) anc.bold--; if (o.italic) anc.italic--; if (o.deco) anc.deco--; }
  };

  html = html.replace(TAG, (_m, slash: string, name: string, attrs: string) => {
    const tag = name.toLowerCase();
    if (DROP_TAGS.has(tag)) return "";
    if (slash) {
      if (UNWRAP.has(tag) && unwrapped[tag].pop()) return "";
      pop(tag);
      return `</${tag}>`;
    }
    const flags = { bold: OWN_BOLD.has(tag), italic: OWN_ITALIC.has(tag), deco: OWN_DECO.has(tag) };
    const kept = keptAttrs(tag, attrs, classes, anc, flags);
    // A class or tag the CSS gives a meaning to may make the content bold, italic or underlined: be careful below it.
    if (tags.has(tag) || tags.has("*") || / class="/.test(kept)) { flags.bold = flags.italic = flags.deco = true; }
    if (UNWRAP.has(tag)) { const bare = kept === ""; unwrapped[tag].push(bare); if (bare) return ""; }
    if (!VOID.has(tag)) {
      open.push({ tag, ...flags });
      if (flags.bold) anc.bold++; if (flags.italic) anc.italic++; if (flags.deco) anc.deco++;
    }
    return `<${tag}${kept}>`;
  });
  return { html, css };
}
