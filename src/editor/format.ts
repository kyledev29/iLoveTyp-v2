/**
 * Smart toggling of bold / italic / underline, independent of CodeMirror so it can be tested on plain strings.
 *
 * Behaviour (same as a word processor):
 *  - Everything selected is already formatted  -> the formatting is removed.
 *  - Nothing or only part of it is formatted    -> existing formatting inside is stripped and the whole
 *    selection is wrapped once (`*a* b` becomes `*a b*`).
 *  - A selection inside a larger formatted span splits it (`*abc def ghi*`, select "def" -> `*abc* def *ghi*`).
 *
 * Typst's `*` and `_` only work on word boundaries, so they are used when the selection is clean (whole words,
 * a non-word character on both sides). Otherwise the function form is used: `#strong[Hel]lo`. Underline is always
 * `#underline[...]`. Markdown uses `**`, `_`/`*` and `<u>`.
 */
export type FmtKind = "bold" | "italic" | "underline";
export type FmtLang = "typst" | "markdown";

/** A formatting span: outer range [from,to), content range [cf,ct). Markers are [from,cf) and [ct,to). */
interface Span { from: number; to: number; cf: number; ct: number }

export interface FmtResult {
  /** Replace text[from,to) with `insert`. */
  from: number; to: number; insert: string;
  /** New selection, in coordinates of the document after the replacement. */
  selFrom: number; selTo: number;
}

const WORD = /[\p{L}\p{N}]/u;
const isWord = (c: string | undefined) => !!c && WORD.test(c);
const isSpace = (c: string | undefined) => !!c && /\s/.test(c);
const isPunct = (c: string | undefined) => !!c && !/[\p{L}\p{N}\s]/u.test(c);

/* ------------------------------------------------------------------ scanning */

/** Index of the `]` that closes a `[` already consumed (depth 1), or -1. */
function matchBracket(s: string, from: number): number {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return i;
  }
  return -1;
}

/** Skips a raw / code span starting with a backtick run at i; returns the index after it. */
function skipBackticks(s: string, i: number): number {
  let k = i; while (s[k] === "`") k++;
  const run = s.slice(i, k);
  const end = s.indexOf(run, k);
  return end < 0 ? k : end + run.length;
}

const blankAhead = (s: string, i: number) => s[i] === "\n" && /^\n[ \t]*(\n|$)/.test(s.slice(i, i + 64));

function scanTypst(s: string, kind: FmtKind): Span[] {
  const spans: Span[] = [];
  const delim = kind === "bold" ? "*" : kind === "italic" ? "_" : "";
  const fn = kind === "bold" ? "#strong[" : kind === "italic" ? "#emph[" : "#underline[";
  let open = -1;
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "`") { i = skipBackticks(s, i); continue; }
    if (c === "$") { let j = i + 1; while (j < s.length && s[j] !== "$") j += s[j] === "\\" ? 2 : 1; i = j + 1; continue; }
    if (c === "/" && s[i + 1] === "/") { const e = s.indexOf("\n", i); i = e < 0 ? s.length : e; continue; }
    if (c === "/" && s[i + 1] === "*") { const e = s.indexOf("*/", i + 2); i = e < 0 ? s.length : e + 2; continue; }
    if (blankAhead(s, i)) { open = -1; i++; continue; }
    if (c === "#" && s.startsWith(fn, i)) {
      const close = matchBracket(s, i + fn.length);
      if (close >= 0) spans.push({ from: i, to: close + 1, cf: i + fn.length, ct: close });
      i += fn.length; continue;
    }
    if (delim && c === delim) {
      const prev = s[i - 1], next = s[i + 1];
      if (open < 0) {
        if (!isWord(prev) && next !== undefined && !isSpace(next)) open = i;
      } else if (prev !== undefined && !isSpace(prev) && !isWord(next)) {
        spans.push({ from: open, to: i + 1, cf: open + 1, ct: i });
        open = -1;
      }
    }
    i++;
  }
  return spans;
}

function scanMarkdown(s: string, kind: FmtKind): Span[] {
  const spans: Span[] = [];
  const lower = s.toLowerCase();
  const tags: [string, string][] = kind === "underline" ? [["<u>", "</u>"]]
    : kind === "bold" ? [["<strong>", "</strong>"], ["<b>", "</b>"]] : [["<em>", "</em>"], ["<i>", "</i>"]];
  for (const [o, c] of tags) {
    for (let i = lower.indexOf(o); i >= 0;) {
      const e = lower.indexOf(c, i + o.length);
      if (e < 0) break;
      spans.push({ from: i, to: e + c.length, cf: i + o.length, ct: e });
      i = lower.indexOf(o, e + c.length);
    }
  }
  if (kind === "underline") return spans;

  const open: Record<string, { s: number; e: number } | null> = { "*": null, "_": null };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "`") { i = skipBackticks(s, i); continue; }
    if (blankAhead(s, i)) { open["*"] = open["_"] = null; i++; continue; }
    if (c !== "*" && c !== "_") { i++; continue; }
    let j = i; while (s[j] === c) j++;
    const len = j - i, prev = s[i - 1], next = s[j];
    const hasDelim = kind === "bold" ? len === 2 || len === 3 : len === 1 || len === 3;
    if (len <= 3 && hasDelim) {
      const canOpen = next !== undefined && !isSpace(next) && (c === "*" || !isWord(prev));
      const canClose = prev !== undefined && !isSpace(prev) && (c === "*" || !isWord(next));
      const o = open[c];
      if (o && canClose) {
        // In a run of three the bold part is the inner one when opening and when closing.
        const cs = kind === "bold" ? i : len === 3 ? i + 2 : i;
        spans.push({ from: o.s, cf: o.e, ct: cs, to: cs + (kind === "bold" ? 2 : 1) });
        open[c] = null;
      } else if (canOpen) {
        const os = kind === "bold" ? (len === 3 ? i + 1 : i) : i;
        open[c] = { s: os, e: os + (kind === "bold" ? 2 : 1) };
      }
    }
    i = j;
  }
  return spans.filter((x) => x.ct >= x.cf).sort((a, b) => a.from - b.from);
}

const scan = (s: string, kind: FmtKind, lang: FmtLang) => (lang === "typst" ? scanTypst(s, kind) : scanMarkdown(s, kind));

/* ------------------------------------------------------------------ choosing the syntax */

function delimiters(kind: FmtKind, lang: FmtLang, prev: string | undefined, first: string | undefined, last: string | undefined, next: string | undefined): [string, string] {
  if (lang === "typst") {
    if (kind === "underline") return ["#underline[", "]"];
    // `*` and `_` need a clean word boundary on both sides; inside a word only the function form works.
    if (!isWord(prev) && !isWord(next)) return kind === "bold" ? ["*", "*"] : ["_", "_"];
    return kind === "bold" ? ["#strong[", "]"] : ["#emph[", "]"];
  }
  if (kind === "underline") return ["<u>", "</u>"];
  // Markdown delimiters must be "flanking": punctuation touching a letter on the outside breaks them.
  const flank = !((isPunct(first) && isWord(prev)) || (isPunct(last) && isWord(next)));
  if (kind === "bold") return flank ? ["**", "**"] : ["<strong>", "</strong>"];
  if (!flank) return ["<em>", "</em>"];
  return !isWord(prev) && !isWord(next) ? ["_", "_"] : ["*", "*"];
}

/* ------------------------------------------------------------------ rebuilding a region */

/** Leading list / heading / quote markers that must stay outside the formatting. */
const PREFIX: Record<FmtLang, RegExp> = {
  typst: /^[ \t]*(?:=+[ \t]+|[-+/][ \t]+|\d+\.[ \t]+)/,
  markdown: /^[ \t]*(?:(?:#{1,6}[ \t]+|[-+*][ \t]+|\d+[.)][ \t]+|>[ \t]?)+)/,
};

/**
 * Rewrites text[R0,R1): removes the markers of `inRegion`, applies `target` to the characters in `segs`
 * (or clears everything when `wipe`), and wraps every run of formatted characters again, one run per line.
 */
function rebuild(
  P: string, kind: FmtKind, lang: FmtLang, R0: number, R1: number, inRegion: Span[],
  segs: [number, number][], target: boolean, wipe: boolean, selA: number, selB: number,
): FmtResult {
  const n = R1 - R0;
  const removed = new Uint8Array(n), fmt = new Uint8Array(n);
  for (const S of inRegion) {
    for (let i = S.from; i < S.cf; i++) removed[i - R0] = 1;
    for (let i = S.ct; i < S.to; i++) removed[i - R0] = 1;
    for (let i = S.cf; i < S.ct; i++) fmt[i - R0] = 1;
  }
  if (wipe) fmt.fill(0);
  for (const [s, e] of segs) for (let i = s; i < e; i++) if (!removed[i - R0]) fmt[i - R0] = target ? 1 : 0;

  const chosen = new Uint8Array(n);
  for (const [s, e] of segs) for (let i = s; i < e; i++) chosen[i - R0] = 1;

  const plain: string[] = [], flags: number[] = [], picked: number[] = [], before = new Array<number>(n + 1);
  for (let i = 0; i < n; i++) {
    before[i] = plain.length;
    if (!removed[i]) { plain.push(P[R0 + i]); flags.push(fmt[i]); picked.push(chosen[i]); }
  }
  before[n] = plain.length;

  let out = "";
  const pos = new Array<number>(plain.length + 1);
  const put = (k: number) => { pos[k] = out.length; out += plain[k]; };
  for (let k = 0; k < plain.length;) {
    if (!flags[k] || plain[k] === "\n") { put(k++); continue; }
    let e = k; while (e < plain.length && flags[e] && plain[e] !== "\n") e++;
    let s = k, t = e;
    while (s < t && /\s/.test(plain[s])) s++;
    while (t > s && /\s/.test(plain[t - 1])) t--;
    for (; k < s; k++) put(k);
    // A run nobody selected and without any letter or digit is just another format's markers (the `**` inside
    // `***x***`): leave it alone instead of wrapping it.
    let keep = false;
    for (let q = s; q < t && !keep; q++) keep = !!picked[q] || isWord(plain[q]);
    if (s < t && keep) {
      const prev = s > 0 ? plain[s - 1] : P[R0 - 1];
      const next = t < plain.length ? plain[t] : P[R1];
      const [o, c] = delimiters(kind, lang, prev, plain[s], plain[t - 1], next);
      out += o;
      for (; k < t; k++) put(k);
      out += c;
    }
    for (; k < e; k++) put(k);
  }
  pos[plain.length] = out.length;

  const ia = before[Math.min(Math.max(selA - R0, 0), n)], ib = before[Math.min(Math.max(selB - R0, 0), n)];
  const selFrom = R0 + pos[ia];
  const selTo = selA === selB ? selFrom : Math.max(selFrom, R0 + (ib > 0 ? pos[ib - 1] + 1 : pos[0]));
  return { from: R0, to: R1, insert: out, selFrom, selTo };
}

/* ------------------------------------------------------------------ public API */

/**
 * Toggles `kind` on text[a,b). `text` should be the paragraph around the selection so unterminated
 * delimiters elsewhere in the document cannot confuse the scan. Returns null when there is nothing to do.
 */
export function computeFormat(text: string, a: number, b: number, kind: FmtKind, lang: FmtLang): FmtResult | null {
  const spans = scan(text, kind, lang);

  if (a === b) {
    // Cursor inside formatted text: remove that formatting. Otherwise start an empty pair.
    const inside = spans.filter((S) => S.cf <= a && a <= S.ct).sort((x, y) => (x.to - x.from) - (y.to - y.from))[0];
    if (inside) return rebuild(text, kind, lang, inside.from, inside.to, [inside], [], false, true, a, a);
    const [o, c] = delimiters(kind, lang, text[a - 1], undefined, undefined, text[a]);
    return { from: a, to: a, insert: o + c, selFrom: a + o.length, selTo: a + o.length };
  }

  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  if (a >= b) return null;

  // One segment per line, without list/heading markers and without surrounding whitespace.
  const segs: [number, number][] = [];
  for (let ls = a === 0 ? 0 : text.lastIndexOf("\n", a - 1) + 1; ls <= b;) {
    let le = text.indexOf("\n", ls); if (le < 0) le = text.length;
    let s = Math.max(ls, a), e = Math.min(le, b);
    const m = PREFIX[lang].exec(text.slice(ls, le));
    if (m) s = Math.max(s, ls + m[0].length);
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (s < e) segs.push([s, e]);
    ls = le + 1;
  }
  if (!segs.length) return null;

  const covered = (i: number) => spans.some((S) => i >= S.from && i < S.to);
  const fully = segs.every(([s, e]) => { for (let i = s; i < e; i++) if (!covered(i)) return false; return true; });

  const affected = spans.filter((S) => S.from < b && S.to > a);
  const R0 = Math.min(a, ...affected.map((S) => S.from));
  const R1 = Math.max(b, ...affected.map((S) => S.to));
  const inRegion = spans.filter((S) => S.from >= R0 && S.to <= R1);
  return rebuild(text, kind, lang, R0, R1, inRegion, segs, !fully, false, segs[0][0], segs[segs.length - 1][1]);
}
