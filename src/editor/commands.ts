import { spliceMarkup, type Pasted } from "./clipboard/spans";
import { EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { computeFormat, type FmtKind, type FmtLang } from "./format";
import { cycleTarget, headingMarker, parseHeading } from "./heading";
import { placeBlock } from "./paste";

/**
 * Transaction that toggles bold / italic / underline on every selection range (see format.ts for the rules).
 * Each range is processed together with its surrounding paragraph so formatting that already exists is recognised.
 */
export function formatTransaction(state: EditorState, kind: FmtKind, lang: FmtLang): TransactionSpec {
  const doc = state.doc;
  return {
    ...state.changeByRange((r) => {
      let first = doc.lineAt(r.from).number, last = doc.lineAt(r.to).number;
      while (first > 1 && doc.line(first - 1).text.trim() !== "") first--;
      while (last < doc.lines && doc.line(last + 1).text.trim() !== "") last++;
      const base = doc.line(first).from;
      const res = computeFormat(state.sliceDoc(base, doc.line(last).to), r.from - base, r.to - base, kind, lang);
      if (!res) return { range: r };
      return {
        changes: { from: base + res.from, to: base + res.to, insert: res.insert },
        range: EditorSelection.range(base + res.selFrom, base + res.selTo),
      };
    }),
    userEvent: "input.format",
    scrollIntoView: true,
  };
}

/** Bold / italic / underline toggle for the toolbar and shortcuts. */
export function toggleFormat(view: EditorView, kind: FmtKind, lang: FmtLang) {
  view.dispatch(formatTransaction(view.state, kind, lang));
  view.focus();
}

/** Wraps the selection (or inserts an empty pair and places the cursor between). */
export function wrapSelection(view: EditorView, before: string, after = before) {
  const { state } = view;
  view.dispatch(
    state.changeByRange((r) => {
      const text = state.sliceDoc(r.from, r.to);
      const wrapped = text.startsWith(before) && text.endsWith(after) && text.length >= before.length + after.length;
      const insert = wrapped ? text.slice(before.length, text.length - after.length) : before + text + after;
      const from = r.from + (wrapped ? 0 : before.length);
      return { changes: { from: r.from, to: r.to, insert }, range: EditorSelection.range(from, from + (wrapped ? insert.length : text.length)) };
    }),
  );
  view.focus();
}

/** Line numbers touched by the selection (a range that ends at the very start of a line does not include it). */
function selectedLineNumbers(state: EditorState): number[] {
  const set = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    let b = state.doc.lineAt(r.to).number;
    if (b > a && state.doc.line(b).from === r.to) b--;
    for (let n = a; n <= b; n++) set.add(n);
  }
  return [...set];
}

/** Heading level (0 = normal text) of the line the cursor is on. */
export function headingLevelAt(state: EditorState, lang: FmtLang): number {
  return parseHeading(state.doc.lineAt(state.selection.main.from).text, lang)?.level ?? 0;
}

/** Makes every selected line a heading of `level`, or normal text for 0. Null when nothing would change. */
export function headingTransaction(state: EditorState, lang: FmtLang, level: number): TransactionSpec | null {
  const nums = selectedLineNumbers(state);
  const changes: { from: number; to?: number; insert: string }[] = [];
  for (const n of nums) {
    const line = state.doc.line(n);
    if (nums.length > 1 && !line.text.trim()) continue; // blank lines inside a multi-line selection stay blank
    const h = parseHeading(line.text, lang);
    if (h) {
      if (h.level !== level) changes.push({ from: line.from + h.start, to: line.from + h.end, insert: level ? headingMarker(lang, level) : "" });
    } else if (level) {
      const indent = lang === "typst" ? /^[ \t]*/.exec(line.text)![0].length : 0;
      changes.push({ from: line.from + indent, insert: headingMarker(lang, level) });
    }
  }
  if (!changes.length) return null;
  const cs = state.changes(changes);
  return { changes: cs, selection: state.selection.map(cs, 1), userEvent: "input.heading", scrollIntoView: true };
}

export function setHeading(view: EditorView, lang: FmtLang, level: number) {
  const tr = headingTransaction(view.state, lang, level);
  if (tr) view.dispatch(tr);
  view.focus();
}

/** The Heading button: text → H3 → H2 → H1 → text. */
export function cycleHeading(view: EditorView, lang: FmtLang) {
  const cur = parseHeading(view.state.doc.lineAt(view.state.selection.main.from).text, lang)?.level ?? 0;
  setHeading(view, lang, cycleTarget(cur));
}

/**
 * Inserts a block of markup (an image, say) on its own line(s). With `at` it goes there, otherwise it replaces the
 * selection. The cursor ends up on the line after it.
 */
export function insertBlock(view: EditorView, lang: FmtLang, block: string, at?: number, gap?: 1 | 2) {
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  const from = at === undefined ? sel.from : Math.min(at, doc.length);
  const to = at === undefined ? sel.to : from;
  const res = placeBlock(
    view.state.sliceDoc(Math.max(0, from - 200), from), view.state.sliceDoc(to, to + 200),
    block, gap ?? (lang === "markdown" ? 2 : 1), from === 0, to === doc.length,
  );
  view.dispatch({ changes: { from, to, insert: res.insert }, selection: EditorSelection.cursor(from + res.cursor), userEvent: "input.paste", scrollIntoView: true });
  view.focus();
}

/**
 * Puts converted pasted markup in place of the range `from`–`to`: block content (a table, a heading …) on lines of its own,
 * anything else straight into the text.
 */
export function insertMarkup(view: EditorView, lang: FmtLang, res: Pasted, from: number, to: number) {
  const doc = view.state.doc;
  from = Math.min(from, doc.length); to = Math.min(Math.max(to, from), doc.length);
  // The text is only looked at when block content comes in: inside `*…*` it needs the delimiters closed and reopened around it.
  const sp = spliceMarkup(res.block ? doc.toString() : "", from, to, res, lang);
  view.dispatch({ changes: { from: sp.from, to: sp.to, insert: sp.insert }, selection: EditorSelection.cursor(sp.from + sp.cursor), userEvent: "input.paste", scrollIntoView: true });
  view.focus();
}

/** Adds or removes a line prefix such as "= ", "- " or "+ " on every selected line. */
export function toggleLinePrefix(view: EditorView, prefix: string) {
  const { state } = view;
  const lines = new Set<number>();
  for (const r of state.selection.ranges) {
    for (let p = r.from; p <= r.to; ) {
      const l = state.doc.lineAt(p);
      lines.add(l.number);
      p = l.to + 1;
    }
  }
  const changes = [...lines].map((n) => {
    const l = state.doc.line(n);
    return l.text.startsWith(prefix)
      ? { from: l.from, to: l.from + prefix.length, insert: "" }
      : { from: l.from, insert: prefix };
  });
  view.dispatch({ changes });
  view.focus();
}

export function insertAtCursor(view: EditorView, text: string) {
  view.dispatch(view.state.replaceSelection(text));
  view.focus();
}

export function gotoLine(view: EditorView, line: number, col = 0) {
  const l = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
  const pos = Math.min(l.from + col, l.to);
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  view.focus();
}
