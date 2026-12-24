import type { LanguageModel, ModelMessage, ToolSet } from "ai";
import { buildDebugMessage, type FixScope } from "./context";
import { runAgent } from "./engine";
import { createModel } from "./providers";
import { systemPrompt } from "./prompts";
import { SKILLS } from "./skills";
import { activeProfile, getAiSettings, isConfigured } from "./settings";
import { handoffAfter, handoffBefore } from "../timeline/handoff";
import { acquire, currentOwner, release } from "./lock";
import { getRun, patchRun, reduceSteps, replaceRun, setHandle, type RunView } from "./store";
import { resizeImage } from "./imageResize";
import { createMemory, type Memory } from "./agent/memory";
import { createTools } from "./tools";
import { trackWorkspace, type TrackedWorkspace } from "./tracked";
import type { AgentEvent, AgentServices, AgentWorkspace, MissingPkg, Problem } from "./types";

export interface FixRequest {
  ws: AgentWorkspace;
  services: AgentServices;
  problems: Problem[];
  missing: MissingPkg[];
  scope: FixScope;
  /** Language name for the model, e.g. "Vietnamese". */
  language: string;
}

interface Session { memory: Memory; history: ModelMessage[]; tracked: TrackedWorkspace; model: LanguageModel; system: string; tools: ToolSet; controller: AbortController | null }
let session: Session | null = null;

function apply(e: AgentEvent) {
  const v = getRun();
  if (!v) return;
  if (e.type === "round") return patchRun({ round: e.round });
  patchRun({ steps: reduceSteps(v.steps, e), ...(e.type === "tool-result" ? { changes: session?.tracked.changes() ?? v.changes } : {}) });
}

async function drive(user?: string) {
  const s = session;
  if (!s || !getRun() || !acquire("debug")) return;
  try { await drive2(s, user); } finally { release("debug"); }
}

async function drive2(s: Session, user?: string) {
  const ctl = new AbortController();
  s.controller = ctl;
  patchRun({ status: "running", round: 0, error: undefined, summary: "" });
  await handoffBefore(); // the user's edits become a snapshot before the AI changes anything
  const out = await runAgent({ model: s.model, system: s.system + s.memory.block(), history: s.history, user, tools: s.tools, signal: ctl.signal, onEvent: apply });
  await handoffAfter({ summary: out.summary, status: out.status }); // and what the AI did becomes the next one
  if (session !== s) return; // the run was dismissed or the editor closed meanwhile
  s.history = out.messages;
  s.controller = null;
  const v = getRun();
  patchRun({ status: out.status, summary: out.summary, error: out.error, changes: s.tracked.changes(), usage: { input: (v?.usage.input ?? 0) + out.usage.input, output: (v?.usage.output ?? 0) + out.usage.output } });
}

/** Starts a Debug run: the agent gets the problems and the source, edits the project directly and re-compiles. */
export async function startFix(req: FixRequest): Promise<void> {
  if (getRun()?.status === "running" || currentOwner()) return;
  const settings = getAiSettings(), profile = activeProfile(settings);
  const base: RunView = { mode: "debug", scope: req.scope, status: "running", round: 0, steps: [], summary: "", changes: [], reverted: false, usage: { input: 0, output: 0 } };
  if (!isConfigured(profile)) return replaceRun({ ...base, status: "error", error: { code: "not-configured", detail: "" } });
  let model: LanguageModel;
  try { model = await createModel(profile); }
  catch (e) { return replaceRun({ ...base, status: "error", error: { code: "unknown", detail: e instanceof Error ? e.message : String(e) } }); }

  const tracked = trackWorkspace(req.ws);
  const system = systemPrompt({ mode: "debug", entry: req.ws.entry(), language: req.language, messages: req.problems.map((p) => p.message) });
  const memory = createMemory(req.ws);
  const tools = createTools({ ws: tracked.ws, services: req.services, skills: SKILLS, memory, caps: { images: !!profile.acceptsImages }, resize: resizeImage });
  const mine: Session = { memory, history: [], tracked, model, system, tools, controller: null };
  session = mine;
  setHandle({
    abort: () => mine.controller?.abort(),
    resume: () => drive(undefined),
    revert: async () => { await mine.tracked.revert(); patchRun({ changes: [], reverted: true }); },
  });
  replaceRun(base);
  await drive(buildDebugMessage(tracked.ws, req.problems, req.missing, req.scope));
}
