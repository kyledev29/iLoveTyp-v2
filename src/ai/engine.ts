import { hasToolCall, isStepCount, parsePartialJson, streamText, type LanguageModel, type ModelMessage, type ToolSet, type UserContent } from "ai";
import { createGuard, SAFETY_CEILING } from "./agent/guard";
import { isFailure } from "./tools";
import type { AgentEvent, FinishStatus, RunError, RunStatus } from "./types";

export interface AgentRunInput {
  model: LanguageModel;
  system: string;
  /** Messages of earlier rounds of this conversation (empty for a new run). */
  history: ModelMessage[];
  /** The new user message; leave undefined to continue where the last run stopped. */
  user?: string | UserContent;
  tools: ToolSet;
  /** Ceiling of model calls. Normally left out: a run pauses when it stops making progress (see agent/guard.ts). */
  maxRounds?: number;
  /** A successful call of one of these ends the run (`finish_task` always does). */
  stopTools?: readonly string[];
  /** Asked after every step: true ends the run. */
  stopIf?: () => boolean;
  signal: AbortSignal;
  onEvent: (e: AgentEvent) => void;
  /** Tools whose arguments are reported while they are still being written (`tool-input` events). */
  streamTools?: readonly string[];
  /** Minimum time between two `tool-input` events of one call. */
  throttleMs?: number;
}

export interface AgentRunOutput {
  status: Exclude<RunStatus, "running">;
  summary: string;
  error?: RunError;
  /** `history` plus everything the model and the tools said, ready to be passed back to continue. */
  messages: ModelMessage[];
  rounds: number;
  usage: { input: number; output: number };
  /** The model ran into its output limit: the last answer is incomplete. */
  cut?: boolean;
}

/** Turns whatever the SDK or the network threw into a code the UI can translate. */
export function explainError(e: unknown): RunError {
  const err = e as { name?: string; message?: string; statusCode?: number; cause?: unknown };
  const msg = err?.message ?? String(e);
  const status = err?.statusCode;
  if (status === 401 || status === 403) return { code: "auth", detail: msg };
  if (status === 404) return { code: "not-found", detail: msg };
  if (status === 429) return { code: "rate-limit", detail: msg };
  if (status && status >= 400 && status < 500) return { code: "bad-request", detail: msg };
  if (err?.name === "TypeError" || /failed to fetch|networkerror|load failed|network request failed/i.test(msg) || /failed to fetch/i.test(String((err?.cause as { message?: string })?.message ?? ""))) return { code: "network", detail: msg };
  return { code: "unknown", detail: msg };
}

const isAbort = (e: unknown, signal: AbortSignal) => signal.aborted || (e as { name?: string })?.name === "AbortError";

/**
 * One run of the tool loop: the model calls tools until it calls `finish_task`, answers without a tool call,
 * or stops making progress (then the caller may ask the user whether to continue).
 */
export async function runAgent(input: AgentRunInput): Promise<AgentRunOutput> {
  const { model, system, history, user, tools, maxRounds = SAFETY_CEILING, stopTools = [], stopIf, signal, onEvent, streamTools = [], throttleMs = 90 } = input;
  const raw = new Map<string, { name: string; text: string; last: number }>();
  const messages: ModelMessage[] = [...history, ...(user !== undefined ? [{ role: "user", content: user } as ModelMessage] : [])];
  const generated: ModelMessage[] = [];
  const usage = { input: 0, output: 0 };
  const guard = createGuard();
  let stopped = false, cut = false;
  let rounds = 0, finish: { status: FinishStatus; summary: string } | null = null, lastText = "", stepText = "", error: RunError | undefined;

  const result = streamText({
    model, instructions: system, messages, tools, abortSignal: signal, maxRetries: 1,
    onError: () => {}, // reported through the stream below; the SDK would only log it a second time
    stopWhen: [isStepCount(maxRounds), hasToolCall("finish_task"), () => guard.stalled(), ({ steps }) => {
      stopped = !!steps.at(-1)?.toolResults.some((r) => stopTools.includes(r.toolName) && !isFailure(String(r.output)));
      stopped ||= !!stopIf?.();
      return stopped;
    }],
    // Only whole steps are kept: a half-finished step (tool call without result) would make the history invalid.
    onStepEnd: (step) => { generated.push(...step.response.messages); },
  });

  try {
    for await (const part of result.fullStream) {
      switch (part.type) {
        case "start-step": rounds++; stepText = ""; onEvent({ type: "round", round: rounds }); break;
        case "tool-input-start":
          onEvent({ type: "tool-start", id: part.id, name: part.toolName });
          if (streamTools.includes(part.toolName)) raw.set(part.id, { name: part.toolName, text: "", last: 0 });
          break;
        case "tool-input-delta": {
          const r = raw.get(part.id);
          if (!r) break;
          r.text += part.delta;
          if (Date.now() - r.last < throttleMs) break;
          r.last = Date.now();
          const parsed = await parsePartialJson(r.text);
          if (parsed.value && typeof parsed.value === "object") onEvent({ type: "tool-input", id: part.id, name: r.name, partial: parsed.value });
          break;
        }
        case "text-delta": stepText += part.text; onEvent({ type: "text", delta: part.text }); break;
        case "tool-call":
          raw.delete(part.toolCallId);
          if (part.toolName === "finish_task") {
            const a = part.input as { status?: FinishStatus; summary?: string };
            finish = { status: a.status === "gave_up" ? "gave_up" : "done", summary: (a.summary ?? "").trim() };
          }
          guard.call(part.toolName, part.input);
          onEvent({ type: "tool-call", id: part.toolCallId, name: part.toolName, input: part.input });
          break;
        case "tool-result": {
          const o = part.output as { summary?: unknown } | string;
          const out = typeof o === "string" ? o : typeof o?.summary === "string" ? o.summary : JSON.stringify(o); // a picture result carries its bytes: the user only needs the summary
          guard.result(part.toolName, isFailure(out));
          onEvent({ type: "tool-result", id: part.toolCallId, name: part.toolName, output: out, failed: isFailure(out) });
          break;
        }
        case "tool-error": {
          const msg = part.error instanceof Error ? part.error.message : String(part.error);
          guard.result(part.toolName, true);
          onEvent({ type: "tool-result", id: part.toolCallId, name: part.toolName, output: `Error: ${msg}`, failed: true });
          break;
        }
        case "finish-step": {
          const u = part.usage as { inputTokens?: number; outputTokens?: number };
          usage.input += u?.inputTokens ?? 0; usage.output += u?.outputTokens ?? 0;
          if (stepText.trim()) lastText = stepText;
          cut = part.finishReason === "length";
          guard.endStep();
          break;
        }
        case "error": if (!isAbort(part.error, signal)) error = explainError(part.error); break;
        case "abort": break;
        default: break;
      }
    }
  } catch (e) {
    if (!isAbort(e, signal)) error = explainError(e);
  }

  const base = { messages: [...messages, ...generated], rounds, usage, cut };
  if (signal.aborted) return { ...base, status: "aborted", summary: "" };
  if (error) return { ...base, status: "error", summary: "", error };
  if (finish) return { ...base, status: finish.status, summary: finish.summary || firstSentence(lastText) };

  let reason = "";
  try { reason = await result.finishReason; } catch { /* already reported */ }
  // Paused by the guard or the ceiling while the model still wanted to call tools.
  if (reason === "tool-calls" && !stopped && (guard.stalled() || rounds >= maxRounds)) return { ...base, status: "limit", summary: firstSentence(lastText) };
  return { ...base, status: "done", summary: firstSentence(lastText) };
}

const firstSentence = (t: string) => t.trim().split(/\n/)[0].slice(0, 280);
