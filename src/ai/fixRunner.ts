import type { LanguageModel, ModelMessage, ToolSet } from "ai";
import { buildDebugMessage, type FixScope } from "./context";
import { runAgent } from "./engine";
import { createModel } from "./providers";
import { systemPrompt } from "./prompts";
import { SKILLS } from "./skills";
import { activeProfile, getAiSettings, isConfigured } from "./settings";
import { getRun, patchRun, replaceRun, setHandle, type RunView } from "./store";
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

interface Session { history: ModelMessage[]; tracked: TrackedWorkspace; model: LanguageModel; system: string; tools: ToolSet; controller: AbortController | null }
let session: Session | null = null;

function apply(e: AgentEvent) {
  const v = getRun();
  if (!v) return;
  if (e.type === "round") return patchRun({ round: e.round });
  if (e.type === "text") {
    const last = v.steps.at(-1);
    if (last?.kind === "text") return patchRun({ steps: [...v.steps.slice(0, -1), { ...last, text: (last.text ?? "") + e.delta }] });
    return patchRun({ steps: [...v.steps, { id: `t${v.steps.length}`, kind: "text", text: e.delta }] });
  }
  if (e.type === "tool-call") return patchRun({ steps: [...v.steps, { id: e.id, kind: "tool", name: e.name, input: e.input, done: false }] });
  patchRun({ steps: v.steps.map((s) => (s.id === e.id ? { ...s, output: e.output, failed: e.failed, done: true } : s)), changes: session?.tracked.changes() ?? v.changes });
}

async function drive(user?: string) {
  const s = session;
  if (!s || !getRun()) return;
  const maxRounds = getAiSettings().maxRounds;
  const ctl = new AbortController();
  s.controller = ctl;
  patchRun({ status: "running", round: 0, maxRounds, error: undefined, summary: "" });
  const out = await runAgent({ model: s.model, system: s.system, history: s.history, user, tools: s.tools, maxRounds, signal: ctl.signal, onEvent: apply });
  if (session !== s) return; // the run was dismissed or the editor closed meanwhile
  s.history = out.messages;
  s.controller = null;
  const v = getRun();
  patchRun({ status: out.status, summary: out.summary, error: out.error, changes: s.tracked.changes(), usage: { input: (v?.usage.input ?? 0) + out.usage.input, output: (v?.usage.output ?? 0) + out.usage.output } });
}

/** Starts a Debug run: the agent gets the problems and the source, edits the project directly and re-compiles. */
export async function startFix(req: FixRequest): Promise<void> {
  if (getRun()?.status === "running") return;
  const settings = getAiSettings(), profile = activeProfile(settings);
  const base: RunView = { mode: "debug", scope: req.scope, status: "running", round: 0, maxRounds: settings.maxRounds, steps: [], summary: "", changes: [], reverted: false, usage: { input: 0, output: 0 } };
  if (!isConfigured(profile)) return replaceRun({ ...base, status: "error", error: { code: "not-configured", detail: "" } });
  let model: LanguageModel;
  try { model = await createModel(profile); }
  catch (e) { return replaceRun({ ...base, status: "error", error: { code: "unknown", detail: e instanceof Error ? e.message : String(e) } }); }

  const tracked = trackWorkspace(req.ws);
  const system = systemPrompt({ mode: "debug", entry: req.ws.entry(), language: req.language, rounds: settings.maxRounds, messages: req.problems.map((p) => p.message) });
  const tools = createTools({ ws: tracked.ws, services: req.services, skills: SKILLS });
  const mine: Session = { history: [], tracked, model, system, tools, controller: null };
  session = mine;
  setHandle({
    abort: () => mine.controller?.abort(),
    resume: () => drive(undefined),
    revert: async () => { await mine.tracked.revert(); patchRun({ changes: [], reverted: true }); },
  });
  replaceRun(base);
  await drive(buildDebugMessage(tracked.ws, req.problems, req.missing, req.scope));
}
