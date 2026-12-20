import { useEffect, useImperativeHandle, useRef, forwardRef } from "react";
import { Compartment, EditorState, Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { typst_lezer } from "codemirror-lang-typst/lezer";
import { langOf, loadLanguage } from "./languages";
import { insertMarkup, toggleFormat } from "./commands";
import { shouldTakeFiles, insideCodeFence, relativePath } from "./paste";
import { fetchImages, prepareHtml, renderPrepared } from "./clipboard";
import { marksAt } from "./clipboard/spans";
import { hasDirectory } from "../lib/folderImport";
import type { Diagnostic } from "../compiler/protocol";

export interface CodeEditorHandle { view: () => EditorView | null; cursorLine: () => number }
export interface EditorOptions {
  fontSize: number; tabSize: number; wrap: boolean; lineNumbers: boolean;
  highlightLine: boolean; autoClose: boolean; autocomplete: boolean;
}

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--surface)", color: "var(--fg)", fontSize: "13.5px" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.55" },
  ".cm-content": { caretColor: "var(--accent)", padding: "8px 0" },
  ".cm-gutters": { backgroundColor: "var(--sunken)", color: "var(--muted)", border: "none" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--accent) 7%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--fg)" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "var(--accent)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "color-mix(in srgb, var(--accent) 28%, transparent)" },
  ".cm-tooltip": { backgroundColor: "var(--surface)", color: "var(--fg)", border: "1px solid var(--line)", borderRadius: "6px" },
  ".cm-panels": { backgroundColor: "var(--sunken)", color: "var(--fg)" },
  ".cm-diag-error": { textDecoration: "underline wavy var(--danger)", textUnderlineOffset: "3px" },
  ".cm-diag-warning": { textDecoration: "underline wavy #d99a00", textUnderlineOffset: "3px" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--accent) 30%, transparent)" },
});

/** Colours for the non-Typst languages, in a light and a dark palette (Typst brings its own look). */
const palette = (c: { kw: string; str: string; num: string; com: string; prop: string; tag: string; def: string; link: string }) => HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.modifier], color: c.kw },
  { tag: [t.string, t.special(t.string), t.regexp, t.inserted], color: c.str },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name)], color: c.num },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: c.com, fontStyle: "italic" },
  { tag: [t.propertyName, t.attributeName, t.labelName], color: c.prop },
  { tag: [t.tagName, t.typeName, t.className, t.namespace], color: c.tag },
  { tag: [t.definition(t.variableName), t.function(t.variableName), t.function(t.propertyName)], color: c.def },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket, t.angleBracket], color: "var(--muted)" },
  { tag: [t.heading, t.strong], fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: [t.link, t.url], color: c.link, textDecoration: "underline" },
  { tag: [t.processingInstruction, t.meta], color: c.com },
  { tag: t.invalid, color: "var(--danger)" },
]);
const lightColors = palette({ kw: "#8250df", str: "#0a7d34", num: "#b35900", com: "#6e7781", prop: "#0550ae", tag: "#116329", def: "#953800", link: "#0969da" });
const darkColors = palette({ kw: "#c297ff", str: "#7ee787", num: "#ffa657", com: "#8b949e", prop: "#79c0ff", tag: "#7ee787", def: "#ffb77c", link: "#79c0ff" });

const setDiagnostics = StateEffect.define<DecorationSet>();
/** Compiler diagnostics as underlines. Kept apart from @codemirror/lint so the language's own linter cannot erase them. */
const diagnosticField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDiagnostics)) value = e.value;
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function toDecorations(state: EditorState, diags: Diagnostic[]): DecorationSet {
  const doc = state.doc;
  const pos = (p: { line: number; col: number }) => {
    const l = doc.line(Math.min(p.line + 1, doc.lines));
    return Math.min(l.from + p.col, l.to);
  };
  const ranges = diags.map((d) => {
    const from = pos(d.from);
    let to = pos(d.to);
    if (to <= from) to = Math.min(from + 1, doc.length);
    return Decoration.mark({ class: d.severity === "warning" ? "cm-diag-warning" : "cm-diag-error", attributes: { title: d.message } }).range(from, Math.max(to, from));
  }).filter((r) => r.to > r.from);
  return Decoration.set(ranges, true);
}

interface Props {
  /** Identity of the open file; changing it swaps the document and resets undo history. */
  docKey: string;
  /** Name of the open file; its extension selects the language (highlighting, brackets, indentation). */
  path: string;
  initial: string;
  dark: boolean;
  opts: EditorOptions;
  diagnostics: Diagnostic[];
  onChange: (text: string) => void;
  /** The cursor moved, the text changed or another file was loaded (the toolbar shows the heading level). */
  onSelection?: () => void;
  /** Files pasted or dropped into the editor. `at` is the drop position, null for a paste. Absent: the editor does not take files. */
  onFiles?: (files: File[], at: number | null) => void;
  /** Stores pictures that came with pasted rich text; per file the project path it was stored at, or null. Absent: pictures stay links. */
  onImages?: (files: File[]) => Promise<(string | null)[]>;
  /** A folder was dropped on the text: it is imported into the project, never inserted. Must read the drop synchronously. */
  onDropFolders?: (dt: DataTransfer) => void;
}

export const CodeEditor = forwardRef<CodeEditorHandle, Props>(function CodeEditor(
  { docKey, path, initial, dark, opts, diagnostics, onChange, onSelection, onFiles, onImages, onDropFolders }, ref,
) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, diagnostics, initial, onSelection, onFiles, onImages, onDropFolders, path });
  latest.current = { onChange, diagnostics, initial, onSelection, onFiles, onImages, onDropFolders, path };
  const shownKey = useRef<string | null>(null);
  const optsKey = JSON.stringify(opts);
  const kind = langOf(path);
  const language = useRef(new Compartment());
  /** Ctrl/Cmd+Shift+V was pressed: the next paste is plain text, whatever else the clipboard holds. */
  const plainPaste = useRef(false);

  useImperativeHandle(ref, () => ({
    view: () => view.current,
    cursorLine: () => { const v = view.current; return v ? v.state.doc.lineAt(v.state.selection.main.head).number : 1; },
  }), []);

  const extensions = (): Extension[] => [
    opts.lineNumbers ? [lineNumbers(), foldGutter()] : [],
    diagnosticField,
    opts.highlightLine ? [highlightActiveLine(), highlightActiveLineGutter()] : [],
    history(), drawSelection(), indentOnInput(), bracketMatching(),
    opts.autoClose ? closeBrackets() : [],
    opts.autocomplete ? autocompletion() : [],
    highlightSelectionMatches(), search({ top: true }),
    // Typst is bundled; any other language is filled into this slot as soon as its chunk has loaded.
    language.current.of(kind === "typst" ? typst_lezer() : []),
    kind === "typst" ? [] : syntaxHighlighting(dark ? darkColors : lightColors),
    EditorState.tabSize.of(opts.tabSize),
    indentUnit.of(" ".repeat(opts.tabSize)),
    EditorView.darkTheme.of(dark),
    opts.wrap ? EditorView.lineWrapping : [],
    theme,
    EditorView.theme({ "&": { fontSize: `${opts.fontSize}px` } }),
    // Pasted or dropped files are stored in the project and inserted by the page (see Editor.tsx).
    EditorView.domEventHandlers({
      keydown(e) {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v") { plainPaste.current = true; setTimeout(() => { plainPaste.current = false; }, 1000); }
        return false;
      },
      paste(e, v) {
        const files = Array.from(e.clipboardData?.files ?? []);
        if (latest.current.onFiles && shouldTakeFiles(files.map((f) => f.name), e.clipboardData?.getData("text/plain") ?? "")) {
          e.preventDefault();
          latest.current.onFiles(files, null);
          return true;
        }
        // Rich text (a spreadsheet range, a web page, a Word or Docs selection) becomes real markup: a table, a heading, a list …
        if (plainPaste.current) { plainPaste.current = false; return false; }
        if (kind !== "typst" && kind !== "markdown") return false;
        const html = e.clipboardData?.getData("text/html");
        const sel = v.state.selection;
        if (!html || sel.ranges.length !== 1) return false;
        const { from, to } = sel.main;
        if (insideCodeFence(v.state.sliceDoc(0, from))) return false;
        const prep = prepareHtml(html);
        if (!prep) return false;
        const ctxAt = (a: number, b: number) => ({ before: v.state.sliceDoc(Math.max(0, a - 200), a), after: v.state.sliceDoc(b, Math.min(v.state.doc.length, b + 200)) });

        const insideAt = (a: number) => marksAt(v.state.sliceDoc(Math.max(0, a - 20000), a), a - Math.max(0, a - 20000), kind);
        const res = renderPrepared(prep, kind, ctxAt(from, to), undefined, insideAt(from));
        if (!res) return false;
        e.preventDefault();
        if (!prep.images.length || !latest.current.onImages) { insertMarkup(v, kind, res, from, to); return true; }

        // Pictures: fetch them and store them in the project first, so they can be inserted as real images. What cannot
        // be fetched stays a link or its alt text.
        const startDoc = v.state.doc, key = shownKey.current, store = latest.current.onImages, docPath = latest.current.path;
        void (async () => {
          const got = await fetchImages(prep.images, { inline: prep.inline });
          const files = new Map<string, string>();
          if (got.size) {
            const entries = [...got];
            const paths = await store(entries.map(([, f]) => f)).catch(() => entries.map(() => null));
            entries.forEach(([src], i) => { const p = paths[i]; if (p) files.set(src, relativePath(docPath, p)); });
          }
          if (view.current !== v || shownKey.current !== key) return; // another file is open now
          // Typing during the download changed the text: then the paste goes to the cursor instead of replacing the old range.
          const same = v.state.doc === startDoc;
          const a = same ? from : v.state.selection.main.head, b = same ? to : a;
          const final = renderPrepared(prep, kind, ctxAt(a, b), files, insideAt(a)) ?? res;
          insertMarkup(v, kind, final, a, b);
        })();
        return true;
      },
      drop(e, v) {
        if (e.dataTransfer && latest.current.onDropFolders && hasDirectory(e.dataTransfer)) {
          e.preventDefault();
          latest.current.onDropFolders(e.dataTransfer);
          return true;
        }
        const files = Array.from(e.dataTransfer?.files ?? []);
        if (!files.length || !latest.current.onFiles) return false;
        e.preventDefault();
        latest.current.onFiles(files, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head);
        return true;
      },
    }),
    // Ctrl/Cmd+B, I, U. Highest precedence: the default keymaps already use Mod-i (select parent) and Mod-u (undo selection).
    kind === "typst" || kind === "markdown" ? Prec.highest(keymap.of([
      { key: "Mod-b", run: (v) => { toggleFormat(v, "bold", kind); return true; }, preventDefault: true },
      { key: "Mod-i", run: (v) => { toggleFormat(v, "italic", kind); return true; }, preventDefault: true },
      { key: "Mod-u", run: (v) => { toggleFormat(v, "underline", kind); return true; }, preventDefault: true },
    ])) : [],
    keymap.of([...(opts.autoClose ? closeBracketsKeymap : []), ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...(opts.autocomplete ? completionKeymap : []), indentWithTab]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) latest.current.onChange(u.state.doc.toString());
      if (u.docChanged || u.selectionSet) latest.current.onSelection?.();
    }),
  ];

  // (Re)create the state when the file, theme or wrapping changes.
  useEffect(() => {
    if (!host.current) return;
    // Same file (theme/wrap toggled): keep what is typed. New file: start from its saved text.
    const keep = view.current && shownKey.current === docKey;
    const doc = keep ? view.current!.state.doc.toString() : latest.current.initial;
    shownKey.current = docKey;
    const state = EditorState.create({ doc, extensions: extensions() });
    if (!view.current) view.current = new EditorView({ state, parent: host.current });
    else view.current.setState(state);
    view.current.dispatch({ effects: setDiagnostics.of(toDecorations(view.current.state, latest.current.diagnostics)) });
    latest.current.onSelection?.();
    if (kind !== "typst" && kind !== "plain") {
      const shown = docKey;
      void loadLanguage(kind).then((ext) => {
        // Ignore the answer if another file was opened in the meantime.
        if (view.current && shownKey.current === shown) view.current.dispatch({ effects: language.current.reconfigure(ext) });
      }).catch(() => undefined); // not cached and offline: the file stays editable as plain text
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey, dark, optsKey]);

  useEffect(() => {
    const v = view.current;
    if (v) v.dispatch({ effects: setDiagnostics.of(toDecorations(v.state, diagnostics)) });
  }, [diagnostics]);

  useEffect(() => () => { view.current?.destroy(); view.current = null; }, []);

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />;
});
