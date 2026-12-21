import { splitLines } from "./tools";
import type { AgentWorkspace, MissingPkg, Problem } from "./types";

export interface MentionedFile { path: string; text: string }
export interface AttachedText { name: string; text: string; truncated?: boolean }
export interface ChatContextInput {
  ws: AgentWorkspace;
  problems: Problem[];
  missing: MissingPkg[];
  mentions: MentionedFile[];
  attachments: AttachedText[];
  /** What the user typed. */
  text: string;
}

const ACTIVE_FULL_MAX_CHARS = 6_000, WINDOW = 40, SELECTION_MAX = 4_000, MENTION_MAX = 20_000, MENTIONS_TOTAL = 40_000, MAX_PROBLEMS = 8, MAX_OUTLINE = 40;
const num = (lines: string[], from: number) => lines.map((l, i) => `${from + i}\t${l}`).join("\n");
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "\n…(cut)" : s);

/** Headings of a Typst or Markdown file, to orient the model in a long file it only sees a window of. */
function outline(lines: string[]): string {
  const out: string[] = [];
  lines.forEach((l, i) => { if (out.length < MAX_OUTLINE && /^\s*(=+|#{1,6})\s+\S/.test(l)) out.push(`${i + 1}: ${l.trim().slice(0, 100)}`); });
  return out.join("\n");
}

/**
 * The text the model receives for one user message: a snapshot of what the user sees right now, then what they typed.
 * It carries enough to answer or edit without a tool call (files, cursor, selection, errors) and no more:
 * the open file is included whole only when it is small, otherwise a window around the cursor plus its outline.
 */
export function buildChatMessage({ ws, problems, missing, mentions, attachments, text }: ChatContextInput): string {
  const parts: string[] = [];
  const files = ws.files().sort((a, b) => a.path.localeCompare(b.path)).map((f) => {
    const t = f.text ? ws.readText(f.path) : null;
    return `${f.path} (${t !== null ? `${splitLines(t).length} lines` : "binary"})`;
  });
  parts.push(`<project entry="${ws.entry()}" active="${ws.active()}">\n${files.join("\n")}\n</project>`);

  const ed = ws.editor?.() ?? null;
  if (ed) {
    const inner: string[] = [`<cursor line="${ed.cursorLine}"/>`];
    if (ed.selection.trim() && ed.selectionLines) inner.push(`<selection lines="${ed.selectionLines[0]}-${ed.selectionLines[1]}">\n${clip(ed.selection, SELECTION_MAX)}\n</selection>`);
    const src = ws.readText(ed.path);
    if (src !== null) {
      const lines = splitLines(src);
      if (src.length <= ACTIVE_FULL_MAX_CHARS) inner.push(`<content>\n${num(lines, 1)}\n</content>`);
      else {
        const from = Math.max(1, ed.cursorLine - WINDOW), to = Math.min(lines.length, ed.cursorLine + WINDOW);
        const o = outline(lines);
        if (o) inner.push(`<outline>\n${o}\n</outline>`);
        inner.push(`<around_cursor of="${lines.length} lines">\n${num(lines.slice(from - 1, to), from)}\n</around_cursor>`);
      }
    }
    parts.push(`<editor file="${ed.path}">\n${inner.join("\n")}\n</editor>`);
  }

  const errors = problems.filter((p) => p.severity === "error");
  if (errors.length || missing.length) {
    const rows = errors.slice(0, MAX_PROBLEMS).map((p, i) => `[${i + 1}] ${p.path}:${p.line}:${p.col} ${p.message}`);
    if (errors.length > MAX_PROBLEMS) rows.push(`… and ${errors.length - MAX_PROBLEMS} more`);
    for (const m of missing) rows.push(`missing package ${m.spec}: ${m.reason}`);
    parts.push(`<compile status="failed" errors="${errors.length}">\n${rows.join("\n")}\n</compile>`);
  } else parts.push('<compile status="ok"/>');

  let budget = MENTIONS_TOTAL;
  const mentioned = mentions.map((m) => {
    const body = clip(m.text, Math.min(MENTION_MAX, Math.max(0, budget)));
    budget -= body.length;
    return `<file path="${m.path}">\n${num(splitLines(body), 1)}\n</file>`;
  });
  if (mentioned.length) parts.push(`<mentioned_files>\n${mentioned.join("\n")}\n</mentioned_files>`);
  if (attachments.length) parts.push(`<attachments>\n${attachments.map((a) => `<attachment name="${a.name}"${a.truncated ? ' truncated="true"' : ""}>\n${a.text}\n</attachment>`).join("\n")}\n</attachments>`);

  return `<context>\n${parts.join("\n")}\n</context>\n\n${text}`;
}
