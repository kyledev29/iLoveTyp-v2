import type { FmtLang } from "../format";
import { isWord, type Mark } from "./ir";
import { placeBlock } from "../paste";

/*
 * Pasting into the middle of `*STRUCTURE | OF THE REPORT*`. Typst (and Markdown) do not let `*…*`, `_…_` carry on across a
 * blank line, and a pasted table, list or several paragraphs brings blank lines with it. So before pasting, the
 * delimiters that are open at the cursor are worked out:
 *   - text that can sit on one line (a sentence, several paragraphs, an image) is joined into one line, and the marks the
 *     surrounding delimiters already apply are left out of it (a pasted `*bold*` would close the outer `*`);
 *   - anything structural is put between a closing and a reopening of the delimiters:  *STRUCTURE*  ⏎⏎ block ⏎⏎  *OF THE REPORT*
 */

export interface Span { open: string; close: string; at: number }   // `at`: where the opening delimiter starts

const WINDOW = 20_000;
const BLANK = /\n[ \t]*\r?\n/g;

/** Where the paragraph that ends at the end of `text` begins. */
function paragraphStart(text: string): number {
  let start = 0;
  for (const m of text.matchAll(BLANK)) start = m.index! + m[0].length;
  return start;
}

// ───────────────────────────── Typst

function typstSpans(text: string): Span[] {
  type Entry = { kind: "[" | "*" | "_"; at: number };
  const st: Entry[] = [];
  const n = text.length;
  const skipString = (j: number) => { j++; while (j < n && text[j] !== '"') { if (text[j] === "\\") j++; j++; } return j + 1; };
  /** The index after the bracket that closes the one at `j`; -1 when it is still open at the end. */
  const skipBalanced = (j: number, open: string, close: string): number => {
    let depth = 0;
    while (j < n) {
      const c = text[j];
      if (c === '"') { j = skipString(j); continue; }
      if (c === "/" && text[j + 1] === "/") { j = text.indexOf("\n", j); if (j < 0) return -1; continue; }
      if (c === "/" && text[j + 1] === "*") { const e = text.indexOf("*/", j + 2); if (e < 0) return -1; j = e + 2; continue; }
      if (c === open) depth++;
      else if (c === close && --depth === 0) return j + 1;
      j++;
    }
    return -1;
  };

  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "/" && text[i + 1] === "/" && text[i - 1] !== ":") { const e = text.indexOf("\n", i); if (e < 0) return []; i = e; continue; }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); if (e < 0) return []; i = e + 2; continue; }
    if (c === "`") {
      let r = 1; while (text[i + r] === "`") r++;
      const e = text.indexOf("`".repeat(r), i + r);
      if (e < 0) return [];           // the cursor is inside raw text
      i = e + r; continue;
    }
    if (c === "$") {
      let e = i + 1; while (e < n && text[e] !== "$") e += text[e] === "\\" ? 2 : 1;
      if (e >= n) return [];          // inside math
      i = e + 1; continue;
    }
    if (c === "#") {                   // `#name(args)` and `#{ code }`: opaque, only a following `[…]` is markup again
      let j = i + 1;
      if (text[j] === "{") { const e = skipBalanced(j, "{", "}"); if (e < 0) return []; i = e; continue; }
      while (j < n && /[\w.-]/.test(text[j])) j++;
      while (text[j] === "(") { const e = skipBalanced(j, "(", ")"); if (e < 0) return []; j = e; }
      i = Math.max(j, i + 1); continue;
    }
    if (c === "[") { st.push({ kind: "[", at: i }); i++; continue; }
    if (c === "]") { for (let k = st.length - 1; k >= 0; k--) if (st[k].kind === "[") { st.length = k; break; } i++; continue; }
    if (c === "*" || c === "_") {
      if (isWord(text[i - 1]) && isWord(text[i + 1])) { i++; continue; }   // inside a word they are plain characters
      let base = -1; for (let k = st.length - 1; k >= 0; k--) if (st[k].kind === "[") { base = k; break; }
      let found = -1; for (let k = st.length - 1; k > base; k--) if (st[k].kind === c) { found = k; break; }
      if (found >= 0) st.length = found; else st.push({ kind: c, at: i });
      i++; continue;
    }
    i++;
  }
  let base = -1; for (let k = st.length - 1; k >= 0; k--) if (st[k].kind === "[") { base = k; break; }
  return st.slice(base + 1).map((e) => ({ open: e.kind, close: e.kind, at: e.at }));
}

// ───────────────────────────── Markdown

function markdownSpans(text: string): Span[] {
  const st: Span[] = [];
  const n = text.length;
  const space = (c: string | undefined) => c === undefined || /\s/.test(c);
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "`") {
      let r = 1; while (text[i + r] === "`") r++;
      const e = text.indexOf("`".repeat(r), i + r);
      if (e < 0) return [];
      i = e + r; continue;
    }
    if (c === "<" && /[a-zA-Z/!]/.test(text[i + 1] ?? "")) { const e = text.indexOf(">", i); if (e > 0) { i = e + 1; continue; } }
    if (c === "]" && text[i + 1] === "(") { const e = text.indexOf(")", i); if (e > 0) { i = e + 1; continue; } }
    if (c === "*" || c === "_" || c === "~") {
      let run = 1; while (text[i + run] === c) run++;
      const prev = text[i - 1], next = text[i + run];
      let tok: string | null = null;
      if (c === "~") tok = run === 2 ? "~~" : null;
      else if (run <= 3) tok = c.repeat(run);
      const intraword = c === "_" && isWord(prev) && isWord(next);
      if (tok && !intraword) {
        const canOpen = !space(next), canClose = !space(prev);
        const at = st.map((s) => s.open).lastIndexOf(tok);
        if (canClose && at >= 0) st.length = at;
        else if (canOpen) st.push({ open: tok, close: tok, at: i });
      }
      i += run; continue;
    }
    i++;
  }
  return st;
}

/** The delimiters still open at the end of `textBefore` within its paragraph, outermost first. */
export function openSpansIn(textBefore: string, lang: FmtLang): Span[] {
  const from = paragraphStart(textBefore);
  const spans = (lang === "typst" ? typstSpans : markdownSpans)(textBefore.slice(from));
  return spans.map((s) => ({ ...s, at: s.at + from }));
}

/** The marks those delimiters apply to what is written inside them. */
export function marksOfSpans(spans: Span[], lang: FmtLang): Mark[] {
  const marks = new Set<Mark>();
  for (const s of spans) {
    if (lang === "typst") marks.add(s.open === "*" ? "bold" : "italic");
    else if (s.open === "~~") marks.add("strike");
    else if (s.open === "**") marks.add("bold");
    else if (s.open === "***") { marks.add("bold"); marks.add("italic"); }
    else marks.add("italic");
  }
  return [...marks];
}

/** The marks that are in force at `pos` of `doc`. */
export function marksAt(doc: string, pos: number, lang: FmtLang): Mark[] {
  return marksOfSpans(openSpansIn(doc.slice(Math.max(0, pos - WINDOW), pos), lang), lang);
}

// ───────────────────────────── the paste itself

export interface Pasted {
  text: string;
  /** Block-level content: on lines of its own, with blank lines around. */
  block: boolean;
  /** The same content as a single line, when it has one (text, images): used inside `*…*` and `_…_`. */
  flat?: string;
}

export interface Splice { from: number; to: number; insert: string; cursor: number }

/** What to write into `doc` at `from`–`to` for a paste; the cursor is relative to the start of `from`. */
export function spliceMarkup(doc: string, from: number, to: number, res: Pasted, lang: FmtLang): Splice {
  const plain = (): Splice => {
    const r = placeBlock(doc.slice(Math.max(0, from - 200), from), doc.slice(to, to + 200), res.text, 2, from === 0, to >= doc.length);
    return { from, to, insert: r.insert, cursor: r.cursor };
  };
  if (!res.block) return { from, to, insert: res.text, cursor: res.text.length };

  const off = Math.max(0, from - WINDOW);
  const spans = openSpansIn(doc.slice(off, from), lang).map((s) => ({ ...s, at: s.at + off }));
  if (!spans.length) return plain();
  if (res.flat !== undefined) return { from, to, insert: res.flat, cursor: res.flat.length };

  // A structural block inside open delimiters: close them, the block, reopen them.
  const ws = (c: string | undefined) => c === " " || c === "\t";
  let a = from;
  const trimBefore = () => { while (a > off && ws(doc[a - 1])) a--; };
  trimBefore();
  const live = spans.slice();
  const empty: Span[] = [];                              // delimiters opened right before the cursor would be empty: not closed, only reopened
  while (live.length) {
    const s = live[live.length - 1];
    if (s.at + s.open.length !== a) break;
    a = s.at; empty.unshift(live.pop()!); trimBefore();
  }
  let b = to;
  while (ws(doc[b])) b++;
  const all = [...live, ...empty];                       // outermost first
  let k = all.length;
  while (k > 0 && doc.startsWith(all[k - 1].close, b)) { b += all[k - 1].close.length; k--; } // closers right after the cursor are used up
  const tail = doc.slice(b, b + WINDOW);
  const rest = tail.slice(0, /\n[ \t]*\r?\n/.exec(tail)?.index ?? tail.length);
  const reopen = all.slice(0, k).filter((s) => rest.includes(s.close)); // only what the rest of the paragraph still closes

  const closers = live.slice().reverse().map((s) => s.close).join("");
  const openers = reopen.map((s) => s.open).join("");
  const r = placeBlock(doc.slice(Math.max(0, a - 200), a) + closers, openers + doc.slice(b, b + 200), res.text, 2, a === 0 && !closers, b >= doc.length && !openers);
  return { from: a, to: b, insert: closers + r.insert + openers, cursor: closers.length + r.cursor };
}
