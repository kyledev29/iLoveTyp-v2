import type { LanguageModel, ModelMessage, UserContent } from "ai";
import { buildChatMessage } from "./chatContext";
import { saveChatFiles } from "./chatFiles";
import { compactHistory, dropBinary, slimHistory } from "./compact";
import { writeStored } from "./chatDb";
import { applyToTurn, getChat, patchTurn, setChat, setChatHandle, type Turn } from "./chatStore";
import { orchestrate } from "./agent/orchestrator";
import { isAwaiting, planPath } from "./agent/plan";
import { handoffAfter, handoffBefore } from "../timeline/handoff";
import { acquire, currentOwner, release } from "./lock";
import { createModel } from "./providers";
import { activeProfile, getAiSettings, isConfigured } from "./settings";
import type { Skill } from "./skills/registry";
import type { SystemPromptInput } from "./prompts/build";
import { previewFor } from "./streaming";
import { resizeImage } from "./imageResize";
import { createMemory, type Memory } from "./agent/memory";
import { createTools, MAX_CHUNK_CHARS } from "./tools";
import { trackWorkspace, type TrackedWorkspace } from "./tracked";
import type { Prepared } from "./attachments";
import type { AgentEvent, AgentServices, AgentWorkspace, MissingPkg, Problem } from "./types";

/** About 60k tokens of conversation; older turns are shrunk or dropped beyond it (see compact.ts). */
export const HISTORY_BUDGET_CHARS = 240_000;

/** The bundled prompts and skills. */
export interface Resources { systemPrompt(input: Omit<SystemPromptInput, "skills">): string; SKILLS: Skill[] }

export interface SendRequest {
  projectId: string;
  ws: AgentWorkspace;
  services: AgentServices;
  /** What the user typed. */
  text: string;
  files: Prepared[];
  /** Project files named with @ in the text. */
  mentions: string[];
  problems: Problem[];
  missing: MissingPkg[];
  /** Language name for the model, e.g. "Vietnamese". */
  language: string;
  /** Set by the Generate dialog: create a whole document, with or without waiting for approval. */
  generate?: "plan" | "direct";
  /** Tests only: prompts and skills read from disk (the bundled ones need Vite). */
  resources?: Resources;
  /** Tests only: use this model instead of the active profile. */
  model?: LanguageModel;
  /** Tests only: how often streamed edits are reported. */
  streamThrottleMs?: number;
  /** Tests only: ceiling of model calls per segment. */
  maxRounds?: number;
}

interface Live { planMode?: "confirm" | "direct"; memory: Memory; request: string | UserContent; ws: AgentWorkspace; maxRounds?: number; turnId: string; projectId: string; model: LanguageModel; system: string; tools: ReturnType<typeof createTools>; tracked: TrackedWorkspace; controller: AbortController | null }
let live: Live | null = null;

/**
 * Shows what the model writes in the editor while it is still writing it. Previews are coalesced (only the latest matters),
 * and a call stops being previewed the moment its arguments are complete, so a late preview can never overwrite the real edit.
 */
function createStreamer(ws: AgentWorkspace) {
  const sink = ws.stream;
  const paths = new Map<string, string>(), done = new Set<string>(), begun = new Set<string>();
  let latest: { id: string; path: string; text: string } | null = null;
  let draining: Promise<void> | null = null;
  const drain = async () => {
    while (latest) {
      const p = latest; latest = null;
      if (done.has(p.id)) continue;
      if (!begun.has(p.path)) { begun.add(p.path); await sink!.begin(p.path); if (done.has(p.id)) continue; }
      sink!.update(p.path, p.text);
    }
  };
  const kick = () => { if (!draining) draining = drain().finally(() => { draining = null; if (latest) kick(); }); };
  return {
    input(id: string, name: string, partial: unknown) {
      if (!sink) return;
      const pv = previewFor(name, partial, (p) => ws.readText(p));
      if (!pv) return;
      paths.set(id, pv.path);
      latest = { id, ...pv };
      kick();
    },
    complete(id: string) { done.add(id); },
    /** The tool has run: whatever it did not commit goes back to the original. */
    async finished(id: string) {
      done.add(id);
      await draining;
      const p = paths.get(id);
      paths.delete(id);
      if (p) sink?.end(p);
    },
    async stop() { for (const id of [...paths.keys()]) await this.finished(id); },
  };
}

/** One line for the timeline: the first line of the assistant's last message. */
function turnSummary(turnId: string): string {
  const last = getChat().turns.find((t) => t.id === turnId)?.steps.filter((s) => s.kind === "text").at(-1)?.text ?? "";
  return last.replace(/[`*_#>]/g, "").trim().split("\n")[0].slice(0, 160);
}

const slimInput = (input: unknown) => {
  // A widget that is waiting for an answer (a template chooser) must still be there after a reload.
  const a = (input ?? {}) as Record<string, unknown>;
  const kept: [string, unknown][] = ["path", "query", "name", "title", "html"].filter((k) => typeof a[k] === "string").map((k) => [k, (a[k] as string).slice(0, k === "html" ? MAX_CHUNK_CHARS : 200)]);
  if (typeof a.line === "number") kept.push(["line", a.line]); // the "show file" button still jumps there after a reload
  return Object.fromEntries(kept);
};
/** The saved copy of a turn keeps what the chips need, not the text of every edit. */
const slimTurn = (t: Turn): Turn => ({ ...t, steps: t.steps.map((s) => (s.kind === "tool" ? { ...s, input: slimInput(s.input), output: s.output?.split("\n")[0].slice(0, 200) } : s)) });

async function persist(unanswered?: string | UserContent) {
  const s = getChat();
  if (!s.projectId) return;
  const history = [...(s.history as ModelMessage[]), ...(unanswered !== undefined ? [{ role: "user", content: unanswered } as ModelMessage] : [])];
  await writeStored({ projectId: s.projectId, turns: s.turns.slice(-60).map(slimTurn), history: dropBinary(history), updatedAt: Date.now() });
}

async function drive(turnId: string, user?: string | UserContent, throttleMs?: number) {
  const l = live;
  if (!l || l.turnId !== turnId || !acquire("chat")) return;
  const settings = getAiSettings(), before = getChat().turns.find((t) => t.id === turnId);
  // A paused plan goes straight to the orchestrator; anything else paused continues its conversation.
  const execute = user === undefined && !!before?.plan;
  const ctl = new AbortController();
  l.controller = ctl;
  patchTurn(turnId, { status: "running", round: 0, error: undefined });
  await handoffBefore(); // the user's edits become a snapshot before the AI changes anything
  const streamer = createStreamer(l.tracked.ws);
  const ws = l.tracked.ws;
  const onEvent = (e: AgentEvent) => {
    if (e.type === "round") return patchTurn(turnId, { round: e.round });
    applyToTurn(turnId, e);
    if (e.type === "tool-input") streamer.input(e.id, e.name, e.partial);
    else if (e.type === "tool-call") streamer.complete(e.id);
    else if (e.type === "tool-result") { void streamer.finished(e.id); patchTurn(turnId, { changes: l.tracked.changes() }); }
  };
  try {
    // Saved before the run too: a reload in the middle must not lose what was asked.
    if (user !== undefined) await persist(user);
    // A new message makes every earlier turn old; a resumed run still needs what its own turn has read.
    const history = compactHistory(slimHistory(getChat().history as ModelMessage[], user === undefined ? 1 : 0), { maxChars: HISTORY_BUDGET_CHARS });
    const out = await orchestrate({
      model: l.model, system: l.system, history, user, request: l.request, tools: l.tools, memory: l.memory, ws, execute, planMode: l.planMode, maxRounds: l.maxRounds, signal: ctl.signal, onEvent,
      streamTools: settings.streamEdits && ws.stream ? ["write_file", "edit_file", "fill_section"] : [], throttleMs,
    });
    await streamer.stop();
    if (live !== l) { await handoffAfter({ summary: "", status: out.status }); return; } // the chat was cleared or the project closed meanwhile
    l.controller = null;
    const prev = getChat().turns.find((t) => t.id === turnId);
    setChat({ history: out.messages });
    patchTurn(turnId, { status: out.status, plan: out.plan ?? prev?.plan, error: out.error, changes: l.tracked.changes(), usage: { input: (prev?.usage.input ?? 0) + out.usage.input, output: (prev?.usage.output ?? 0) + out.usage.output } });
    await handoffAfter({ summary: turnSummary(turnId), status: out.status });
    await persist();
  } finally { release("chat"); }
}

/** Sends a user message and runs the agent on it. */
export async function sendMessage(req: SendRequest): Promise<void> {
  const chat = getChat();
  if (chat.projectId !== req.projectId || chat.turns.at(-1)?.status === "running" || currentOwner()) return;
  const settings = getAiSettings(), profile = activeProfile(settings);
  const turn: Turn = {
    id: crypto.randomUUID(), text: req.text, attachments: req.files.map((f) => ({ name: f.name, kind: f.kind })), mentions: req.mentions,
    steps: [], status: "running", round: 0, changes: [], reverted: false, usage: { input: 0, output: 0 }, at: Date.now(),
  };
  setChat((s) => ({ turns: [...s.turns, turn], draft: "", pending: [] }));

  let model = req.model;
  if (!model) {
    if (!isConfigured(profile)) return patchTurn(turn.id, { status: "error", error: { code: "not-configured", detail: "" } });
    try { model = await createModel(profile); }
    catch (e) { return patchTurn(turn.id, { status: "error", error: { code: "unknown", detail: e instanceof Error ? e.message : String(e) } }); }
  }

  const res: Resources = req.resources ?? (await import("./resources"));
  const tracked = trackWorkspace(req.ws);
  // Written past the change tracking: "Undo all changes" must not make the agent forget.
  const memory = createMemory(req.ws);
  // Written past the change tracking too: undoing the agent's changes must not delete what the user uploaded.
  const { saved, unsaved } = await saveChatFiles(req.ws, req.files);
  const mentions = req.mentions.flatMap((path) => { const text = req.ws.readText(path); return text === null ? [] : [{ path, text }]; });
  const context = buildChatMessage({
    ws: tracked.ws, problems: req.problems, missing: req.missing, mentions, text: req.generate ? `<generate mode="${req.generate}"/>\n${req.text}` : req.text,
    uploads: saved.map((s) => s.path),
    attachments: unsaved.filter((f) => f.text !== undefined).map((f) => ({ name: f.name, text: f.text!, truncated: f.truncated })),
  });
  const natives = req.files.flatMap((f) => (f.native ? [f.native] : []));
  const user: string | UserContent = natives.length ? [{ type: "text", text: context }, ...natives] : context;

  const awaiting = isAwaiting(req.ws.readText(planPath((p) => req.ws.readText(p))) ?? "");
  live = {
    planMode: req.generate === "plan" ? "confirm" : req.generate,
    turnId: turn.id, projectId: req.projectId, model, tracked, request: user, memory, ws: req.ws, maxRounds: req.maxRounds, controller: null,
    system: res.systemPrompt({ mode: req.generate || awaiting ? "generate" : "chat", entry: req.ws.entry(), language: req.language, messages: req.problems.map((p) => p.message), custom: settings.customInstructions }),
    tools: createTools({ ws: tracked.ws, services: req.services, skills: res.SKILLS, memory, widgets: true, finish: false, caps: { images: !!profile?.acceptsImages }, resize: resizeImage }),
  };
  setChat({ live: turn.id });
  setChatHandle({
    abort: () => live?.controller?.abort(),
    resume: () => drive(turn.id, undefined, req.streamThrottleMs),
    undo: async () => {
      if (!live || live.turnId !== turn.id) return;
      await live.tracked.revert();
      patchTurn(turn.id, { changes: [], reverted: true });
      await persist();
    },
  });
  await drive(turn.id, user, req.streamThrottleMs);
}

/** Starts an empty conversation (the saved one is replaced). */
export async function newChat() {
  live?.controller?.abort();
  live = null;
  setChatHandle(null);
  setChat({ turns: [], history: [], live: null, draft: "", pending: [] });
  await persist();
}
