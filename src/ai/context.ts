import { splitLines } from "./tools";
import type { AgentWorkspace, MissingPkg, Problem } from "./types";

/** What "Fix with AI" was pressed for. */
export type FixScope = { kind: "one"; problem: Problem } | { kind: "all" } | { kind: "missing"; pkg: MissingPkg };

const FULL_FILE_MAX_LINES = 150, FULL_FILE_MAX_CHARS = 9_000, WINDOW = 12, TOTAL_FILE_CHARS = 30_000, MAX_LISTED = 25;
const key = (p: Problem) => `${p.severity}|${p.path}|${p.line}|${p.col}|${p.message}`;

const num = (lines: string[], from: number) => lines.map((l, i) => `${from + i}\t${l}`).join("\n");

/** Source for the files that have problems: the whole file when it is small, otherwise a window around each problem. */
function sources(ws: AgentWorkspace, problems: Problem[]): string {
  const byFile = new Map<string, Problem[]>();
  for (const p of problems) (byFile.get(p.path) ?? byFile.set(p.path, []).get(p.path)!).push(p);
  let budget = TOTAL_FILE_CHARS;
  const out: string[] = [];
  for (const [path, list] of byFile) {
    const text = ws.readText(path);
    if (text === null || budget <= 0) continue;
    const lines = splitLines(text);
    let body: string, note: string;
    if (lines.length <= FULL_FILE_MAX_LINES && text.length <= FULL_FILE_MAX_CHARS) {
      body = num(lines, 1); note = `all ${lines.length} lines`;
    } else {
      const ranges: [number, number][] = [];
      for (const p of [...list].sort((a, b) => a.line - b.line)) {
        const from = Math.max(1, p.line - WINDOW), to = Math.min(lines.length, p.line + WINDOW), last = ranges.at(-1);
        if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to); else ranges.push([from, to]);
      }
      body = ranges.map(([f, t]) => num(lines.slice(f - 1, t), f)).join("\n…\n"); note = `excerpts of ${lines.length} lines`;
    }
    body = body.slice(0, budget); budget -= body.length;
    out.push(`<file path="${path}" ${note}>\n${body}\n</file>`);
  }
  return out.join("\n");
}

/**
 * The first user message of a Debug run. It carries what the model needs to start fixing without a tool call:
 * where the problems are and the source around them. Everything else it can fetch with tools.
 */
export function buildDebugMessage(ws: AgentWorkspace, problems: Problem[], missing: MissingPkg[], scope: FixScope): string {
  const seen = new Set<string>();
  const unique = problems.filter((p) => !seen.has(key(p)) && seen.add(key(p)));
  const errors = unique.filter((p) => p.severity === "error"), warnings = unique.filter((p) => p.severity !== "error");

  let focus: Problem[], others: Problem[], intro: string;
  if (scope.kind === "one") {
    focus = [scope.problem]; others = unique.filter((p) => key(p) !== key(scope.problem));
    intro = "Fix this one problem. The other problems are listed only because they may be related (for example consequences of the same mistake); do not work on them unless they share the cause.";
  } else if (scope.kind === "missing") {
    focus = []; others = errors;
    intro = `Resolve the missing package ${scope.pkg.spec} (${scope.pkg.reason}). You may give up, replace it with built-in features, or remove it, as described in your instructions.`;
  } else {
    focus = errors; others = warnings.slice(0, 10);
    intro = errors.length || missing.length ? "Fix all the errors and missing packages listed below. Warnings are optional." : "There are no errors. Only fix the warnings if it is trivial and safe, then finish.";
  }

  const fmt = (p: Problem, i: number) => `[${i + 1}] ${p.severity} ${p.path}:${p.line}:${p.col} ${p.message}`;
  const parts: string[] = [intro];
  parts.push(`<project entry="${ws.entry()}" active="${ws.active()}">\n${ws.files().sort((a, b) => a.path.localeCompare(b.path)).map((f) => {
    const t = f.text ? ws.readText(f.path) : null;
    return `${f.path} (${t !== null ? `${splitLines(t).length} lines` : "binary"})`;
  }).join("\n")}\n</project>`);
  if (focus.length) parts.push(`<problems count="${focus.length}">\n${focus.slice(0, MAX_LISTED).map(fmt).join("\n")}${focus.length > MAX_LISTED ? `\n… and ${focus.length - MAX_LISTED} more (compile shows them)` : ""}\n</problems>`);
  if (missing.length) parts.push(`<missing_packages>\n${missing.map((m) => `${m.spec} — ${m.reason}`).join("\n")}\n</missing_packages>`);
  if (others.length) parts.push(`<other_problems>\n${others.slice(0, MAX_LISTED).map(fmt).join("\n")}\n</other_problems>`);
  const src = sources(ws, scope.kind === "missing" ? [] : focus);
  if (src) parts.push(`<source>\n${src}\n</source>`);
  if (scope.kind === "missing") {
    const imports = ws.files().filter((f) => f.text).flatMap((f) => (ws.readText(f.path) ?? "").split("\n").map((l, i) => ({ path: f.path, line: i + 1, text: l })).filter((x) => x.text.includes(scope.pkg.spec.replace(/^@/, "@"))));
    if (imports.length) parts.push(`<import_sites>\n${imports.slice(0, 10).map((x) => `${x.path}:${x.line}: ${x.text.trim().slice(0, 160)}`).join("\n")}\n</import_sites>`);
  }
  return parts.join("\n\n");
}
