import type { AgentWorkspace, MissingPkg, Problem } from "./types";

/** What "Fix with AI" was pressed for. */
export type FixScope = { kind: "one"; problem: Problem } | { kind: "all" } | { kind: "missing"; pkg: MissingPkg };

const MAX_LISTED = 10, MAX_OTHERS = 5;
const key = (p: Problem) => `${p.severity}|${p.path}|${p.line}|${p.col}|${p.message}`;

/**
 * The first user message of a Debug run: where the problems are, each with its offending line.
 * The model reads the surrounding source and the rest of the project with its tools.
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
  const withLine = (p: Problem, i: number) => {
    const src = ws.readText(p.path)?.split("\n")[p.line - 1];
    return src === undefined ? fmt(p, i) : `${fmt(p, i)}\n    ${p.line} | ${src.slice(0, 160)}`;
  };
  const more = (n: number) => (n > 0 ? `\n… and ${n} more (compile shows them)` : "");
  const parts: string[] = [intro, `<project entry="${ws.entry()}" active="${ws.active()}" files="${ws.files().length}"/>`];
  if (focus.length) parts.push(`<problems count="${focus.length}">\n${focus.slice(0, MAX_LISTED).map(withLine).join("\n")}${more(focus.length - MAX_LISTED)}\n</problems>`);
  if (missing.length) parts.push(`<missing_packages>\n${missing.map((m) => `${m.spec} — ${m.reason}`).join("\n")}\n</missing_packages>`);
  if (others.length) parts.push(`<other_problems>\n${others.slice(0, MAX_OTHERS).map(fmt).join("\n")}${more(others.length - MAX_OTHERS)}\n</other_problems>`);
  if (scope.kind === "missing") {
    const imports = ws.files().filter((f) => f.text).flatMap((f) => (ws.readText(f.path) ?? "").split("\n").map((l, i) => ({ path: f.path, line: i + 1, text: l })).filter((x) => x.text.includes(scope.pkg.spec)));
    if (imports.length) parts.push(`<import_sites>\n${imports.slice(0, 10).map((x) => `${x.path}:${x.line}: ${x.text.trim().slice(0, 160)}`).join("\n")}\n</import_sites>`);
  }
  return parts.join("\n\n");
}
