import type { Align, Block, Cell, Inline, List, Mark, TableRow } from "./ir";
import { parseDecls, type Decls } from "./css";

/*
 * HTML (as found on the clipboard: Excel, Google Sheets/Docs, Word, web pages …) → blocks.
 *
 * What is kept is what has a meaning in a document: structure (tables with their spans, headings, lists, quotes, code),
 * inline semantics (bold, italic, underline, strike, sup/sub, highlight, code, links) and the alignment of table
 * columns. Colours, fonts, sizes, widths and backgrounds are dropped. Semantics may also come from CSS, since that is
 * how Docs, Word and Excel express them (`font-weight:700` on a span, `.xl65 {font-weight:700}` in a <style>).
 */

type Eff = Partial<Record<Mark, boolean>>;

const SKIP = new Set(["script", "style", "noscript", "template", "head", "title", "meta", "link", "iframe", "object", "embed", "svg", "canvas", "video", "audio", "select", "option", "datalist", "textarea", "input", "button", "map", "colgroup", "col"]);
const CONTAINER = new Set(["div", "section", "article", "header", "footer", "main", "nav", "aside", "form", "fieldset", "figure", "figcaption", "address", "center", "details", "summary", "dl", "dt", "dd", "body", "html", "hgroup", "legend", "caption", "tbody", "thead", "tfoot", "tr", "td", "th", "p"]);
const BLOCK_SELECTOR = "address,article,aside,blockquote,caption,center,details,dd,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,summary,table,ul";

const BLOCK_TAGS = new Set(BLOCK_SELECTOR.split(","));

/** The CSS properties that matter, from the document's own <style> sheets and an element's style attribute. */
class Style {
  private byClass = new Map<string, { tag?: string; decls: Decls }[]>();
  private general: { sel: string; decls: Decls }[] = [];

  constructor(cssText: string) {
    // The CSS text is read here rather than through document.styleSheets: Office writes `<!-- … -->` and mso-* rules
    // that a CSS parser may drop together with the rules around them, and only a few properties matter anyway.
    const css = cssText
      .replace(/<!--|-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@[^{;]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "").replace(/@[^{;]*;/g, "");
    const SIMPLE = /^([a-z][a-z0-9]*)?\.(-?[_a-zA-Z][\w-]*)$/i;
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const decls = parseDecls(m[2]);
      if (!Object.keys(decls).length) continue;
      for (const sel of m[1].split(",")) {
        const t = sel.trim(), sm = SIMPLE.exec(t);
        if (sm) {
          const list = this.byClass.get(sm[2]) ?? [];
          list.push({ tag: sm[1]?.toLowerCase(), decls });
          this.byClass.set(sm[2], list);
        } else if (t) this.general.push({ sel: t, decls });
      }
    }
  }

  private cache = new WeakMap<Element, Decls>();

  of(el: Element): Decls {
    const hit = this.cache.get(el);
    if (hit) return hit;
    const out: Decls = {};
    for (const g of this.general) {
      let ok: boolean;
      if (g.sel === "*") ok = true;
      else if (/^[a-z][a-z0-9]*$/i.test(g.sel)) ok = el.localName === g.sel.toLowerCase(); // `td { … }`, the common case, without a selector engine
      else { try { ok = el.matches(g.sel); } catch { ok = false; } }
      if (ok) Object.assign(out, g.decls);
    }
    for (const c of Array.from(el.classList)) for (const r of this.byClass.get(c) ?? []) if (!r.tag || r.tag === el.localName) Object.assign(out, r.decls);
    const inline = el.getAttribute("style");
    if (inline) Object.assign(out, parseDecls(inline));
    this.cache.set(el, out);
    return out;
  }
}

const hidden = (el: Element, st: Decls) => el.hasAttribute("hidden") || st.display === "none" || /^all/.test(st["mso-hide"] ?? "");

/** Inline semantics an element adds (true) or cancels (false); absent: inherited. */
function marksOf(tag: string, st: Decls): Eff {
  const m: Eff = {};
  switch (tag) {
    case "b": case "strong": m.bold = true; break;
    case "i": case "em": case "cite": case "dfn": case "var": m.italic = true; break;
    case "u": case "ins": m.underline = true; break;
    case "s": case "strike": case "del": m.strike = true; break;
    case "sup": m.sup = true; break;
    case "sub": m.sub = true; break;
    case "mark": m.mark = true; break;
  }
  const fw = st["font-weight"];
  if (fw) m.bold = /^(bold|bolder|[6-9]00)$/.test(fw);
  const fs = st["font-style"];
  if (fs) m.italic = /^(italic|oblique)/.test(fs);
  const td = st["text-decoration-line"] ?? st["text-decoration"];
  if (td) {
    if (/none/.test(td)) { m.underline = false; m.strike = false; }
    else { if (/underline/.test(td)) m.underline = true; if (/line-through/.test(td)) m.strike = true; }
  }
  const va = st["vertical-align"];
  if (va) { m.sup = va === "super"; m.sub = va === "sub"; }
  return m;
}

const merge = (eff: Eff, own: Eff): Eff => ({ ...eff, ...own });

/** Innermost first, so that the outermost mark ends up around the rest. */
const WRAP_ORDER: Mark[] = ["bold", "italic", "sub", "sup", "underline", "strike", "mark"];
function wrap(eff: Eff, node: Inline): Inline {
  for (const k of WRAP_ORDER) if (eff[k]) node = { t: "mark", k, c: [node] };
  return node;
}

/** Only absolute web links survive; Google's click-tracking redirects are unwrapped. */
function cleanHref(raw: string | null): string | null {
  let h = (raw ?? "").trim();
  if (h.startsWith("//")) h = "https:" + h;
  if (!/^(https?|mailto|tel|ftp):/i.test(h)) return null;
  try {
    const u = new URL(h);
    if (/(^|\.)google\.[a-z.]+$/i.test(u.hostname) && u.pathname === "/url") {
      const q = u.searchParams.get("q") ?? u.searchParams.get("url");
      if (q && /^https?:/i.test(q)) return q;
    }
  } catch { /* keep as is */ }
  return h;
}

// ───────────────────────────── inline

function walkInline(node: Node, eff: Eff, out: Inline[], S: Style): void {
  if (node.nodeType === 3) {
    const v = (node as Text).data.replace(/[\u200B\uFEFF]/g, "").replace(/[\s\u00A0]+/g, " ");
    if (v) out.push(wrap(eff, { t: "text", v }));
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element, tag = el.localName, st = S.of(el);
  if (SKIP.has(tag) || hidden(el, st) || /^ignore/.test(st["mso-list"] ?? "")) return;
  if (tag === "br") { out.push({ t: "br" }); return; }
  if (tag === "wbr") return;
  if (tag === "img") {
    const src = (el.getAttribute("src") ?? "").trim();
    if (/^(https?:|data:image\/)/i.test(src)) out.push({ t: "img", src, alt: (el.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim() });
    return;
  }
  const e = merge(eff, marksOf(tag, st));
  if (tag === "code" || tag === "kbd" || tag === "samp" || tag === "tt") {
    const v = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (v) out.push(wrap(e, { t: "code", v }));
    return;
  }
  const kids: Inline[] = [];
  const blockish = BLOCK_TAGS.has(tag);
  if (tag === "q") kids.push({ t: "text", v: "“" });
  for (const ch of Array.from(el.childNodes)) walkInline(ch, e, kids, S);
  if (tag === "q") kids.push({ t: "text", v: "”" });
  const href = tag === "a" ? cleanHref(el.getAttribute("href")) : null;
  if (blockish) out.push({ t: "text", v: " " });
  if (href && kids.length) out.push({ t: "link", href, c: stripMark(kids, "underline") }); // links are underlined anyway
  else out.push(...kids);
  if (blockish) out.push({ t: "text", v: " " });
}

/** Collapses whitespace the way a browser does, drops what is empty and merges neighbours that carry the same marks. */
export function cleanInline(nodes: Inline[]): Inline[] {
  const state: { lastSpace: boolean; last: { t: "text"; v: string } | null } = { lastSpace: true, last: null };
  const pass = (list: Inline[]): Inline[] => {
    const out: Inline[] = [];
    for (const n of list) {
      if (n.t === "text") {
        let v = n.v;
        if (state.lastSpace && v.startsWith(" ")) v = v.slice(1);
        if (!v) continue;
        const t = { t: "text" as const, v };
        out.push(t); state.last = t; state.lastSpace = v.endsWith(" ");
      } else if (n.t === "br") {
        if (state.last) state.last.v = state.last.v.replace(/ $/, "");
        out.push(n); state.last = null; state.lastSpace = true;
      } else if (n.t === "code" || n.t === "img") {
        out.push(n); state.last = null; state.lastSpace = false;
      } else {
        const c = pass(n.c);
        if (c.length) out.push({ ...n, c });
      }
    }
    return out;
  };
  const trim = (list: Inline[], atEnd: boolean): void => {
    while (list.length) {
      const n = list[atEnd ? list.length - 1 : 0];
      if (n.t === "br") { list.splice(atEnd ? list.length - 1 : 0, 1); continue; }
      if (n.t === "text") {
        n.v = atEnd ? n.v.replace(/ +$/, "") : n.v.replace(/^ +/, "");
        if (!n.v) { list.splice(atEnd ? list.length - 1 : 0, 1); continue; }
      } else if (n.t === "mark" || n.t === "link") {
        trim(n.c, atEnd);
        if (!n.c.length) { list.splice(atEnd ? list.length - 1 : 0, 1); continue; }
      }
      return;
    }
  };
  const out = pass(nodes);
  trim(out, false); trim(out, true);
  return mergeRuns(out, new Set());
}

function mergeRuns(list: Inline[], anc: ReadonlySet<Mark>): Inline[] {
  const out: Inline[] = [];
  for (const n of list) {
    if (n.t === "mark" && anc.has(n.k)) { out.push(...mergeRuns(n.c, anc)); continue; }
    const prev = out[out.length - 1];
    if (n.t === "text" && prev?.t === "text") prev.v += n.v;
    else if (n.t === "mark" && prev?.t === "mark" && prev.k === n.k) prev.c.push(...n.c);
    else if (n.t === "link" && prev?.t === "link" && prev.href === n.href) prev.c.push(...n.c);
    else out.push(n.t === "mark" || n.t === "link" ? { ...n, c: [...n.c] } : n.t === "text" ? { ...n } : n);
  }
  return out.map((n) => (n.t === "mark" ? { ...n, c: mergeRuns(n.c, new Set([...anc, n.k])) } : n.t === "link" ? { ...n, c: mergeRuns(n.c, anc) } : n));
}

function stripMark(list: Inline[], k: Mark): Inline[] {
  return list.flatMap((n): Inline[] => (n.t === "mark" ? (n.k === k ? stripMark(n.c, k) : [{ ...n, c: stripMark(n.c, k) }]) : n.t === "link" ? [{ ...n, c: stripMark(n.c, k) }] : [n]));
}

const inlineOf = (el: Element, eff: Eff, S: Style): Inline[] => {
  const buf: Inline[] = [];
  for (const ch of Array.from(el.childNodes)) walkInline(ch, eff, buf, S);
  return cleanInline(buf);
};

// ───────────────────────────── blocks

function rawText(node: Node): string {
  if (node.nodeType === 3) return (node as Text).data;
  if (node.nodeType !== 1) return "";
  if ((node as Element).localName === "br") return "\n";
  return Array.from(node.childNodes).map(rawText).join("");
}

interface WordItem { level: number; ordered: boolean; blocks: Block[] }

function wordLists(items: WordItem[]): Block[] {
  const root: Block[] = [];
  const stack: { level: number; list: List }[] = [];
  for (const it of items) {
    while (stack.length) {
      const t = stack[stack.length - 1];
      if (t.level > it.level || (t.level === it.level && t.list.ordered !== it.ordered)) stack.pop(); else break;
    }
    let top = stack[stack.length - 1];
    if (!top || top.level < it.level) {
      const list: List = { t: "list", ordered: it.ordered, start: 1, items: [] };
      if (!top) root.push(list);
      else { const parent = top.list.items[top.list.items.length - 1]; if (parent) parent.push(list); else top.list.items.push([list]); }
      top = { level: it.level, list };
      stack.push(top);
    }
    top.list.items.push(it.blocks);
  }
  return root;
}

function parseList(el: Element, eff: Eff, S: Style): List {
  const ordered = el.localName === "ol";
  const list: List = { t: "list", ordered, start: ordered ? parseInt(el.getAttribute("start") ?? "1", 10) || 1 : 1, items: [] };
  for (const ch of Array.from(el.children)) {
    const tag = ch.localName, st = S.of(ch);
    if (hidden(ch, st)) continue;
    if (tag === "li") {
      const blocks = walkBlocks(ch, merge(eff, marksOf(tag, st)), S);
      if (blocks.length) list.items.push(blocks);
    } else if (tag === "ul" || tag === "ol") { // Google Docs nests a list as a sibling of the items instead of inside one
      const nested = parseList(ch, eff, S);
      if (!nested.items.length) continue;
      const last = list.items[list.items.length - 1];
      if (last) last.push(nested); else list.items.push([nested]);
    }
  }
  return list;
}

const alignOf = (el: Element, st: Decls): Align | undefined => {
  const a = (el.getAttribute("align") ?? st["text-align"] ?? "").toLowerCase();
  return a === "left" || a === "right" || a === "center" ? a : undefined;
};

function parseTable(table: Element, eff: Eff, S: Style): Block[] {
  const head: Element[] = [], body: Element[] = [], foot: Element[] = [];
  const rowsOf = (sec: Element, into: Element[]) => { for (const r of Array.from(sec.children)) if (r.localName === "tr") into.push(r); };
  for (const ch of Array.from(table.children)) {
    const n = ch.localName;
    if (n === "thead") rowsOf(ch, head); else if (n === "tbody") rowsOf(ch, body); else if (n === "tfoot") rowsOf(ch, foot); else if (n === "tr") body.push(ch);
  }
  const visible = (e: Element) => !hidden(e, S.of(e));
  const trs = [...head, ...body, ...foot].filter(visible);
  const cellsOf = (tr: Element) => Array.from(tr.children).filter((c) => (c.localName === "td" || c.localName === "th") && visible(c));

  let header = head.filter(visible).length;
  if (!header) while (header < trs.length && cellsOf(trs[header]).length && cellsOf(trs[header]).every((c) => c.localName === "th")) header++;

  // Place every cell on the grid the way HTML does: cells skip the columns that a rowspan from above still occupies.
  const busy: number[] = [];                 // busy[x]: how many following rows column x is still taken by a rowspan
  const rows: TableRow[] = [];
  let cols = 0;
  trs.forEach((tr, y) => {
    const taken: boolean[] = [];
    const cells: Cell[] = [];
    let x = 0;
    for (const td of cellsOf(tr)) {
      while (taken[x] || (busy[x] ?? 0) > 0) x++;
      const st = S.of(td);
      const colspan = Math.min(Math.max(parseInt(td.getAttribute("colspan") ?? "1", 10) || 1, 1), 1000);
      let rowspan = parseInt(td.getAttribute("rowspan") ?? "1", 10);
      if (!(rowspan >= 0)) rowspan = 1;
      rowspan = Math.min(rowspan === 0 ? trs.length - y : rowspan, trs.length - y);
      const own = marksOf(td.localName, st);
      if (td.localName === "th" && own.bold === undefined) own.bold = true; // browsers show header cells in bold
      cells.push({ c: walkBlocks(td, merge(eff, own), S), x, y, colspan, rowspan, align: alignOf(td, st) });
      for (let i = 0; i < colspan; i++) taken[x + i] = true;
      x += colspan;
    }
    const width = Math.max(taken.length, busy.length);
    let filled = 0;
    for (let i = 0; i < width; i++) if (taken[i] || (busy[i] ?? 0) > 0) filled++;
    for (let i = 0; i < width; i++) if ((busy[i] ?? 0) > 0) busy[i]--;
    for (const c of cells) if (c.rowspan > 1) for (let i = 0; i < c.colspan; i++) busy[c.x + i] = c.rowspan - 1;
    cols = Math.max(cols, width);
    rows.push({ cells, pad: filled }); // `pad` holds the filled count until the width of the table is known
  });
  if (!cols) return [];
  for (const r of rows) r.pad = Math.max(0, cols - r.pad);

  if (rows.length === 1 && rows[0].cells.length === 1) return rows[0].cells[0].c; // a single cell is text, not a table

  // A column is aligned when all of its (non-empty, one column wide) body cells say so, and say the same.
  const align: (Align | undefined)[] = [];
  for (let c = 0; c < cols; c++) {
    const seen = new Set<Align | undefined>();
    for (const r of rows) for (const cell of r.cells) if (cell.y >= header && cell.x === c && cell.colspan === 1 && cell.c.length) seen.add(cell.align);
    align.push(seen.size === 1 ? [...seen][0] : undefined);
  }
  for (const r of rows) for (const cell of r.cells) if (cell.align && cell.align === align[cell.x]) cell.align = undefined;
  return [{ t: "table", rows, cols, header, align }];
}

export function walkBlocks(parent: Element, eff: Eff, S: Style): Block[] {
  const blocks: Block[] = [];
  let buf: Inline[] = [];
  let word: WordItem[] = [];
  const flush = () => {
    const c = cleanInline(buf);
    buf = [];
    if (c.length) blocks.push({ t: "p", c });
  };
  const flushWord = () => { if (word.length) { blocks.push(...wordLists(word)); word = []; } };

  for (const ch of Array.from(parent.childNodes)) {
    if (ch.nodeType !== 1) { if (ch.nodeType === 3) { if (!/^\s*$/.test((ch as Text).data) || buf.length) walkInline(ch, eff, buf, S); } continue; }
    const el = ch as Element, tag = el.localName, st = S.of(el);
    if (SKIP.has(tag) || hidden(el, st)) continue;
    const e = merge(eff, marksOf(tag, st));

    const ml = st["mso-list"];
    if (tag === "p" && ml && ml !== "none" && !/^ignore/.test(ml)) { // a Word list item
      flush();
      const marker = el.querySelector('[style*="mso-list" i]')?.textContent ?? "";
      word.push({ level: parseInt(/level(\d+)/.exec(ml)?.[1] ?? "1", 10), ordered: /^\s*[\p{L}\p{N}]+[.)]/u.test(marker), blocks: walkBlocks(el, e, S) });
      continue;
    }
    flushWord();

    if (/^h[1-6]$/.test(tag)) {
      flush();
      const c = cleanInline(stripMark(inlineOf(el, e, S), "bold").flatMap((n): Inline[] => (n.t === "br" ? [{ t: "text", v: " " }] : [n])));
      if (c.length) blocks.push({ t: "h", level: Number(tag[1]), c });
    } else if (tag === "ul" || tag === "ol" || tag === "menu" || tag === "dir") {
      flush();
      const l = parseList(el, e, S);
      if (l.items.length) blocks.push(l);
    } else if (tag === "table") {
      flush();
      blocks.push(...parseTable(el, e, S));
    } else if (tag === "blockquote") {
      flush();
      const c = walkBlocks(el, e, S);
      if (c.length) blocks.push({ t: "quote", c });
    } else if (tag === "pre") {
      flush();
      const code = el.querySelector("code");
      const cls = `${el.className} ${code?.className ?? ""} ${el.parentElement?.className ?? ""}`;
      const lang = /(?:language|lang)-([\w+#.-]+)/.exec(cls)?.[1] ?? /highlight-source-([\w-]+)/.exec(cls)?.[1] ?? "";
      const v = rawText(el).replace(/\u00A0/g, " ").replace(/\r\n?/g, "\n").replace(/^\n/, "").replace(/\s+$/, "");
      if (v) blocks.push({ t: "pre", v, lang });
    } else if (tag === "hr") {
      flush();
      blocks.push({ t: "hr" });
    } else if (CONTAINER.has(tag) || el.querySelector(BLOCK_SELECTOR)) {
      flush();
      blocks.push(...walkBlocks(el, e, S));
    } else walkInline(el, eff, buf, S);
  }
  flushWord();
  flush();
  return blocks;
}

/**
 * @param css the page's stylesheets when they were taken out of the HTML beforehand (sanitizeHtml); any `<style>`
 *            left in the HTML is read as well
 */
export function parseHtml(html: string, css = ""): Block[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const inDoc = Array.from(doc.querySelectorAll("style")).map((e) => e.textContent ?? "").join("\n");
  return walkBlocks(doc.body, {}, new Style(css + "\n" + inDoc));
}
