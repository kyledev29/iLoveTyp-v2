/**
 * TASK ANALYZER -> PLANNER -> ORCHESTRATOR -> EVALUATOR -> finish or re-plan.
 *
 * The analyzer and planner are the first model call: an easy request is simply answered (no extra cost);
 * a big one calls `create_plan`. The orchestrator is this code: it runs one step at a time, each with a fresh, small context,
 * judges the result, and asks for a new plan when a step fails.
 */
import { tool, type LanguageModel, type ModelMessage, type ToolSet, type UserContent } from "ai";
import { z } from "zod";
import { runAgent, type AgentRunOutput } from "../engine";
import type { AgentEvent, AgentWorkspace } from "../types";
import type { Memory } from "./memory";
import { addToRequest, isAwaiting, markStep, nextStep, parsePlan, planPath, renderPlan, replaceOpenSteps, setAwaiting, type NewStep, type PlanStep } from "./plan";
import { gateTools } from "./gate";

const MAX_REPLANS = 3, MAX_STEPS = 40, TOTAL_ROUNDS = 300;
/** Tools a research step may use: it looks, it does not touch. */
const READ_ONLY = ["list_files", "read_file", "search", "diff_files", "view_file", "list_fonts", "compile", "search_packages", "read_package_readme", "list_package_files", "read_package_file", "read_skill", "show_file", "remember", "forget"];

export interface OrchestratorOutput extends AgentRunOutput { /** The plan file, when the turn used one. */ plan?: string }

export interface OrchestratorInput {
  model: LanguageModel;
  system: string;
  history: ModelMessage[];
  /** The new user message; undefined continues where the last run stopped. */
  user?: string | UserContent;
  /** The request of this turn: every step of a plan is given it again. */
  request: string | UserContent;
  tools: ToolSet;
  /** Its notes join the system prompt of every segment; failures are noted in it. */
  memory?: Memory;
  ws: AgentWorkspace;
  signal: AbortSignal;
  onEvent: (e: AgentEvent) => void;
  streamTools?: readonly string[];
  throttleMs?: number;
  /** Skip the planner and run the plan file (the "Run plan" button, or continuing a paused plan). */
  execute?: boolean;
  /**
   * How the Generate dialog was sent. "confirm": nothing but the plan is written until the user approves it.
   * "direct": a plan never waits. Left out in ordinary chat, where the model decides.
   */
  planMode?: "confirm" | "direct";
  /** Tests only: the ceiling of one segment. */
  maxRounds?: number;
}

const stepSchema = z.object({
  type: z.enum(["research", "edit", "verify"]),
  title: z.string().min(1),
  details: z.string().optional().describe("What to do and what the result must contain: files, sections, length"),
});

export async function orchestrate(input: OrchestratorInput): Promise<OrchestratorOutput> {
  const { ws, signal, onEvent, tools: base } = input;
  const usage = { input: 0, output: 0 };
  let rounds = 0;
  const path = planPath((p) => ws.readText(p));
  const readPlan = () => ws.readText(path) ?? "";

  /** One model loop. Retries once when the answer was cut off or the connection dropped in the middle of it. */
  async function segment(history: ModelMessage[], user: string | UserContent | undefined, tools: ToolSet, stopTools: string[], stopIf?: () => boolean): Promise<AgentRunOutput> {
    let h = history, u = user, lastFailure = "";
    for (let attempt = 0; ; attempt++) {
      const offset = rounds;
      const out = await runAgent({
        model: input.model, system: input.system + (input.memory?.block() ?? ""), history: h, user: u, tools, signal, stopTools, stopIf,
        maxRounds: input.maxRounds, streamTools: input.streamTools, throttleMs: input.throttleMs,
        onEvent: (e) => {
          if (e.type === "tool-result" && e.failed) lastFailure = `${e.name}: ${e.output.slice(0, 200)}`;
          onEvent(e.type === "round" ? { type: "round", round: offset + e.round } : e);
        },
      });
      rounds += out.rounds; usage.input += out.usage.input; usage.output += out.usage.output;
      const broken = out.cut || (out.status === "error" && (out.error?.code === "unknown" || out.error?.code === "network") && out.rounds > 0);
      // Noted by the code, not left to the model: the continued run must not walk into the same wall.
      if (out.status === "limit" && lastFailure) await input.memory?.add(`A run was paused while repeating itself. Last error, try another way: ${lastFailure}`, "lesson");
      if (!broken || attempt > 0 || signal.aborted) return out;
      h = out.messages;
      u = "Your previous answer was cut off before it was finished (too long for one call). Continue from the files as they are now. Write much smaller pieces: one section per tool call.";
    }
  }

  /* ---------- re-planning ---------- */
  let replans = 0;
  const reviseTool = tool({
    description: "Replace all steps of the plan that are still open with a better list. Use it when what you learned shows the plan is wrong or incomplete.",
    inputSchema: z.object({ steps: z.array(stepSchema).min(1).max(20), reason: z.string() }),
    execute: async ({ steps }: { steps: NewStep[] }) => {
      if (replans >= MAX_REPLANS) return "Error: the plan was already revised too often. Finish with what is there.";
      replans++;
      await ws.writeText(path, replaceOpenSteps(readPlan(), steps));
      return `OK: ${path} now has these open steps: ${steps.map((s) => s.title).join("; ")}`;
    },
  });

  /* ---------- analyze + plan (one ordinary turn) ---------- */
  // A paused planning turn is continued, never executed: the approval is still missing.
  let gated = input.planMode === "confirm" || isAwaiting(readPlan());
  if (!input.execute || gated) {
    let decided: "review" | "run" | null = null;
    const said = requestText(input.user ?? input.request);
    // Saved before the model runs: the request and the gate then survive a question, a widget or a reload.
    if (input.planMode === "confirm" && input.user !== undefined) await ws.writeText(path, renderPlan("Waiting for a plan", [], said, true));
    const tools: ToolSet = {
      ...gateTools(base, path, () => gated),
      create_plan: tool({
        description: `Plan a large task before doing it: long documents, articles, documentation, presentations, multi-file changes, or anything that needs research first. The plan is saved to ${path} and each step is then carried out separately. Do NOT use it for questions or small edits. Call it alone, and write no document content in the same answer.`,
        inputSchema: z.object({
          goal: z.string().min(1),
          steps: z.array(stepSchema).min(2).max(20),
          review: z.boolean().describe("true: nothing runs yet; you then present the plan your own way and let the user decide. false: start right away."),
        }),
        execute: async ({ goal, steps, review: asked }) => {
          const review = gated ? true : input.planMode === "direct" ? false : asked;
          const before = readPlan();
          const request = (isAwaiting(before) && parsePlan(before).request) || said;
          await ws.writeText(path, renderPlan(goal, steps, request, gated));
          decided = review ? "review" : "run";
          return review ? `OK: plan saved to ${path}.${base.show_file ? ` Open it for the user with show_file (mode "open").` : ""} Now present it and ask for what you need, in the way that fits best (show_widget with data-send and data-open buttons, a form, or a short question). Then end your answer.` : `OK: plan saved to ${path}.`;
        },
      }),
      run_plan: tool({
        description: `Carry out the open steps of the existing plan in ${path}: when the user approves it, asks to continue, or after you changed it on their request.`,
        inputSchema: z.object({}),
        execute: async () => {
          if (decided === "review") return "Error: the user has not seen the plan yet. Present it and end your answer.";
          if (input.planMode === "confirm") return "Error: the user has not approved the plan yet. Present it and end your answer.";
          if (!nextStep(parsePlan(readPlan()))) return `Error: ${path} has no open step.`;
          if (gated) {
            gated = false;
            await ws.writeText(path, addToRequest(setAwaiting(readPlan(), false), said));
          }
          decided = "run";
          return "OK: starting.";
        },
      }),
    };
    const out = await segment(input.history, input.user, tools, [], () => decided === "run");
    // The model may have rewritten the plan file: the gate stays until the approval.
    if (gated && !isAwaiting(readPlan()) && readPlan()) await ws.writeText(path, setAwaiting(readPlan(), true));
    const done = decided as "review" | "run" | null; // set inside the tools
    if (!done || out.status !== "done") return { ...out, rounds, usage };
    if (done === "review") return { ...out, rounds, usage, plan: path };
  }

  /* ---------- execute ---------- */
  const reports: string[] = [];
  const finishWith = (status: AgentRunOutput["status"], error?: AgentRunOutput["error"]): OrchestratorOutput => {
    const text = reports.join("\n");
    // The next turns see the request and what came of it, not every tool call of every step.
    const messages: ModelMessage[] = [
      ...input.history,
      ...(input.user !== undefined ? [{ role: "user", content: input.user } as ModelMessage] : []),
      { role: "assistant", content: `Plan ${path} ${status === "done" ? "finished" : "not finished"}.\n${text}` },
    ];
    return { status, error, summary: reports.at(-1)?.replace(/^- /, "").slice(0, 280) ?? "", messages, rounds, usage, plan: path };
  };

  let failed = false;
  for (let count = 0; count < MAX_STEPS; count++) {
    if (signal.aborted) return finishWith("aborted");
    const plan = parsePlan(readPlan());
    let step: PlanStep | null = nextStep(plan);
    if (!step) {
      // Evaluator: whatever the steps claim, a project that no longer compiles is not finished.
      const report = await ws.compile().catch(() => null);
      const errors = report?.problems.filter((p) => p.severity === "error") ?? [];
      if (!errors.length || replans >= MAX_REPLANS) { failed ||= errors.length > 0; break; }
      replans++;
      await ws.writeText(path, replaceOpenSteps(readPlan(), [{ type: "verify", title: "Fix the compile errors", details: errors.slice(0, 5).map((p) => `${p.path}:${p.line} ${p.message}`).join("\n") }]));
      continue;
    }
    if (rounds >= TOTAL_ROUNDS) return finishWith("limit");

    let result: { status: "done" | "failed"; report: string } | null = null;
    const complete = tool({
      description: "Finish the current step. Call it once, as soon as this step (and only this step) is done or cannot be done.",
      inputSchema: z.object({ status: z.enum(["done", "failed"]), report: z.string().describe("Short, in the user's language: what was done, and the facts later steps need") }),
      execute: (r) => { result = r; return "Recorded."; },
    });
    const request = withSavedRequest(input.request, parsePlan(readPlan()).request);
    const usable = step.type === "research" ? Object.fromEntries(Object.entries(base).filter(([n]) => READ_ONLY.includes(n))) : base;
    const out = await segment([], stepMessage(request, path, readPlan(), step), { ...usable, complete_step: complete, revise_plan: reviseTool }, ["complete_step", "revise_plan"]);
    if (out.status === "aborted" || out.status === "limit") return finishWith(out.status);
    if (out.status === "error") return finishWith("error", out.error);

    const r = result as { status: "done" | "failed"; report: string } | null; // set inside the tool
    const revised = nextStep(parsePlan(readPlan()))?.title !== step.title;
    if (!r && revised) continue;
    const state = r?.status === "failed" || out.cut ? "failed" : "done";
    const report = r?.report || out.summary || step.title;
    reports.push(`- ${report}`);
    await ws.writeText(path, markStep(readPlan(), step, state, report));
    if (state === "failed") {
      await input.memory?.add(`Step "${step.title}" failed: ${report}`, "lesson");
      step = { ...step, report };
      const before = replans;
      if (replans < MAX_REPLANS) await segment([], `${stepMessage(request, path, readPlan(), step)}\n\nThis step FAILED: ${report}\nDo not do the work now. Call revise_plan with the steps that reach the goal another way. If there is no way, answer why.`, { revise_plan: reviseTool }, ["revise_plan"]);
      if (replans === before) { failed = true; break; }
    }
  }
  if (nextStep(parsePlan(readPlan())) && !failed) return finishWith("limit");
  const final = reports.at(-1)?.slice(2);
  if (final) onEvent({ type: "text", delta: final });
  return finishWith(failed ? "gave_up" : "done");
}

/** The whole context of one step: the request, the plan with the reports so far, and what to do now. */
function stepMessage(request: string | UserContent, path: string, plan: string, step: PlanStep): string | UserContent {
  const now = `<plan file="${path}">\n${plan}\n</plan>\n\nYou are carrying out this plan. Do ONLY this step now:\n[${step.type}] ${step.title}\n${step.details}\n\nEarlier steps are done; their reports are in the plan. Read files for their content. When the step is finished, call complete_step.`;
  return typeof request === "string" ? `${request}\n\n${now}` : [...(request as Exclude<UserContent, string>), { type: "text", text: now }];
}

/** What the user wrote, without the editor snapshot that travels with it. */
export function requestText(content: string | UserContent): string {
  const text = typeof content === "string" ? content : content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
  return text.replace(/<context>[\s\S]*?<\/context>\s*/g, "").replace(/<generate mode="\w+"\/>\s*/g, "").trim();
}

/** The saved request replaces the words of this turn ("ok, go"); files sent with this turn are kept. */
function withSavedRequest(current: string | UserContent, saved: string): string | UserContent {
  if (!saved) return current;
  if (typeof current === "string") return saved;
  return [{ type: "text", text: saved }, ...(current as Exclude<UserContent, string>).filter((p) => p.type !== "text")];
}
