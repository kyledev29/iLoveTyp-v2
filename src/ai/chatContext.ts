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
  /** Paths of the files uploaded with this message and saved in the project. */
  uploads?: string[];
  /** What the user typed. */
  text: string;
}

const SELECTION_MAX = 2_000, MAX_PROBLEMS = 3;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "\n…(cut)" : s);

/**
 * The text the model receives for one user message: where the user is, then what they typed.
 * It holds pointers, not contents: the model reads what it needs with its tools. Only what no tool can reach is
 * carried whole (the selection is what "this" means).
 */
export function buildChatMessage({ ws, problems, missing, mentions, attachments, uploads = [], text }: ChatContextInput): string {
  const parts: string[] = [`<project entry="${ws.entry()}" active="${ws.active()}" files="${ws.files().length}"/>`];
  const count = (t: string) => splitLines(t).length;

  const ed = ws.editor?.() ?? null;
  if (ed) {
    const src = ws.readText(ed.path);
    const open = `<editor file="${ed.path}"${src === null ? "" : ` lines="${count(src)}"`} cursor_line="${ed.cursorLine}"`;
    parts.push(ed.selection.trim() && ed.selectionLines
      ? `${open}>\n<selection lines="${ed.selectionLines[0]}-${ed.selectionLines[1]}">\n${clip(ed.selection, SELECTION_MAX)}\n</selection>\n</editor>`
      : `${open}/>`);
  }

  const errors = problems.filter((p) => p.severity === "error");
  if (errors.length || missing.length) {
    const rows = errors.slice(0, MAX_PROBLEMS).map((p, i) => `[${i + 1}] ${p.path}:${p.line}:${p.col} ${p.message}`);
    if (errors.length > MAX_PROBLEMS) rows.push(`… and ${errors.length - MAX_PROBLEMS} more (compile shows them)`);
    for (const m of missing) rows.push(`missing package ${m.spec}: ${m.reason}`);
    parts.push(`<compile status="failed" errors="${errors.length}">\n${rows.join("\n")}\n</compile>`);
  } else parts.push('<compile status="ok"/>');

  if (mentions.length) parts.push(`<mentioned_files>\n${mentions.map((m) => `${m.path} (${count(m.text)} lines)`).join("\n")}\n</mentioned_files>`);

  // Outside <context>: older snapshots are dropped from the history, but what was uploaded stays known.
  const size = (p: string) => { const t = ws.readText(p); return t === null ? "" : ` (${count(t)} lines)`; };
  const uploaded = uploads.length ? `<chat_files>\n${uploads.map((p) => `${p}${size(p)}`).join("\n")}\n</chat_files>\n\n` : "";
  // Only for a file that could not be saved: its text has to travel in the message.
  const attached = attachments.length ? `<attachments>\n${attachments.map((a) => `<attachment name="${a.name}"${a.truncated ? ' truncated="true"' : ""}>\n${a.text}\n</attachment>`).join("\n")}\n</attachments>\n\n` : "";

  return `<context>\n${parts.join("\n")}\n</context>\n\n${uploaded}${attached}${text}`;
}
