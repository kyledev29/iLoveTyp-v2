/**
 * The plan of a long task, kept as Markdown in the project. The file is the only source of truth: the orchestrator reads it
 * again before every step, so the user can edit, reorder, add or remove steps while reviewing it or during the run.
 *
 *   - [ ] **research** Title          [ ] open, [x] done, [!] failed
 *     Details, indented.
 *     > Report written after the step ran.
 */
export type StepType = "research" | "edit" | "verify";
export type StepState = "open" | "done" | "failed";
export interface PlanStep { type: StepType; title: string; details: string; report: string; state: StepState; /** 0-based line of the checkbox */ line: number }
export interface Plan { goal: string; steps: PlanStep[]; /** What the user asked for, kept so that every step and every later turn still has it */ request: string }
export interface NewStep { type: StepType; title: string; details?: string }

export const PLAN_MARK = "<!-- ilovetyp:plan -->";
/** While this line is in the plan file, only that file may be written: the user has not approved the plan yet. */
export const AWAITING_MARK = "<!-- ilovetyp:awaiting-approval -->";
const MAX_REQUEST_CHARS = 12_000;
const STEP_RE = /^[-*] \[([ xX!])\]\s+(?:(?:\*\*|\()(research|edit|verify)(?:\*\*|\))\s*)?(.+?)\s*$/i;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

const renderStep = (s: NewStep) => [`- [ ] **${s.type}** ${oneLine(s.title)}`, ...(s.details?.trim() ? s.details.trim().split("\n").map((l) => `  ${l}`) : [])].join("\n");

/** The request is quoted line by line, so that nothing in it can be read as a goal or a step. */
const quote = (s: string) => s.trim().slice(0, MAX_REQUEST_CHARS).split("\n").map((l) => `> ${l}`).join("\n");

export function renderPlan(goal: string, steps: NewStep[], request = "", awaiting = false): string {
  const head = [PLAN_MARK, ...(awaiting ? [AWAITING_MARK] : []), `# ${oneLine(goal)}`].join("\n");
  return `${head}\n\n${request.trim() ? `## Request\n${quote(request)}\n\n## Steps\n` : ""}${steps.map(renderStep).join("\n")}\n`;
}

export const isAwaiting = (text: string) => text.split("\n").some((l) => l.trim() === AWAITING_MARK);
export const setAwaiting = (text: string, on: boolean): string => {
  const rest = text.split("\n").filter((l) => l.trim() !== AWAITING_MARK);
  if (on) rest.splice(rest[0]?.trim() === PLAN_MARK ? 1 : 0, 0, AWAITING_MARK);
  return rest.join("\n");
};

export function parsePlan(text: string): Plan {
  const lines = text.split("\n");
  const goal = lines.find((l) => /^#\s/.test(l))?.replace(/^#\s+/, "").trim() ?? "";
  const steps: PlanStep[] = [];
  let current: PlanStep | null = null;
  lines.forEach((l, line) => {
    const m = STEP_RE.exec(l);
    if (m) {
      const state: StepState = m[1] === " " ? "open" : m[1] === "!" ? "failed" : "done";
      steps.push((current = { type: (m[2]?.toLowerCase() as StepType) ?? "edit", title: m[3], details: "", report: "", state, line }));
    } else if (current && /^\s+\S/.test(l)) {
      const body = l.trim();
      const key = body.startsWith(">") ? "report" : "details";
      current[key] += (current[key] ? "\n" : "") + body.replace(/^>\s?/, "");
    } else if (l.trim()) current = null;
  });
  const request = lines.filter((l) => l.startsWith(">")).map((l) => l.replace(/^>\s?/, "")).join("\n").trim();
  return { goal, steps, request };
}

export const nextStep = (p: Plan) => p.steps.find((s) => s.state === "open") ?? null;

/** Ticks a step and notes its report. Everything else in the file (the user's notes included) stays as it is. */
export function markStep(text: string, step: PlanStep, state: StepState, report: string): string {
  const now = parsePlan(text).steps;
  // The user may have edited the file while the step ran: find the step by its title, preferring the same line.
  const hit = now.find((s) => s.line === step.line && s.title === step.title) ?? now.find((s) => s.title === step.title && s.state === "open");
  if (!hit) return text;
  const lines = text.split("\n");
  lines[hit.line] = lines[hit.line].replace(/\[[ xX!]\]/, state === "done" ? "[x]" : state === "failed" ? "[!]" : "[ ]");
  if (report.trim()) {
    let end = hit.line + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    lines.splice(end, 0, `  > ${oneLine(report).slice(0, 600)}`);
  }
  return lines.join("\n");
}

/** Adds what the user said when approving (their choices) below the request. */
export function addToRequest(text: string, more: string): string {
  const lines = text.split("\n");
  const last = lines.map((l) => l.startsWith(">")).lastIndexOf(true);
  if (!more.trim()) return text;
  if (last === -1) return `${text.replace(/\n+$/, "")}\n\n${quote(more)}\n`;
  lines.splice(last + 1, 0, ">", quote(`On approval: ${more.trim()}`));
  return lines.join("\n");
}

/** Replaces every open step with new ones; finished and failed steps stay as a record. */
export function replaceOpenSteps(text: string, steps: NewStep[]): string {
  const lines = text.split("\n");
  const open = parsePlan(text).steps.filter((s) => s.state === "open");
  for (const s of [...open].reverse()) {
    let end = s.line + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    lines.splice(s.line, end - s.line);
  }
  return `${lines.join("\n").replace(/\n+$/, "")}\n${steps.map(renderStep).join("\n")}\n`;
}

/** Where the plan lives. A `plan.md` the user wrote themselves is left alone. */
export function planPath(read: (p: string) => string | null): string {
  const own = read("plan.md");
  return own === null || own.startsWith(PLAN_MARK) ? "plan.md" : "agent-plan.md";
}
