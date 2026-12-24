import type { ModelMessage } from "ai";

const CONTEXT_RE = /<context>[\s\S]*?<\/context>\s*/g;
const OMITTED_NOTE: ModelMessage = { role: "user", content: "[Earlier messages of this conversation were left out to save space.]" };
const BIG_RESULT = 400, BIG_INPUT = 600;

/** A rough size in characters; it is only compared with a budget. */
export const sizeOf = (m: ModelMessage[]) => JSON.stringify(m).length;

/** A copy of the conversation for storage: pictures and files become short notes (the bytes are not worth keeping). */
const isMedia = (p: { type: string }) => p.type === "file" || p.type === "image" || p.type === "image-data" || p.type === "file-data" || p.type === "media";
function dropToolMedia(m: ModelMessage): ModelMessage {
  if (m.role !== "tool") return m;
  return { ...m, content: m.content.map((p) => (p.type === "tool-result" && p.output.type === "content" ? { ...p, output: { ...p.output, value: p.output.value.map((v) => (isMedia(v) ? { type: "text" as const, text: "[picture omitted]" } : v)) } } : p)) } as ModelMessage;
}

export function dropBinary(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((m) => (m.role === "tool" ? dropToolMedia(m) : m)).map((m) => (m.role === "user" && Array.isArray(m.content) ? stripUser({ ...m, content: m.content.map((p) => (p.type === "image" || p.type === "file" ? { type: "text" as const, text: "[attachment omitted]" } : p)) } as ModelMessage, false) : m));
}

/** Older turns do not need the project snapshot that was attached to their user message (it is stale), nor their pictures. */
function stripUser(m: ModelMessage, dropContext = true): ModelMessage {
  if (m.role !== "user" || !dropContext) return m;
  if (typeof m.content === "string") return { ...m, content: m.content.replace(CONTEXT_RE, "") };
  return { ...m, content: m.content.map((p) => (p.type === "text" ? { ...p, text: p.text.replace(CONTEXT_RE, "") } : p.type === "image" || p.type === "file" ? { type: "text" as const, text: "[attachment omitted]" } : p)) } as ModelMessage;
}

/** Long tool outputs and long edit arguments of older turns are replaced by short notes. */
function shrink(m: ModelMessage): ModelMessage {
  if (m.role === "tool") {
    return { ...m, content: m.content.map((p) => (p.type === "tool-result" && JSON.stringify(p.output).length > BIG_RESULT ? { ...p, output: { type: "text" as const, value: "[older result omitted]" } } : p)) } as ModelMessage;
  }
  if (m.role === "assistant" && Array.isArray(m.content)) {
    return { ...m, content: m.content.map((p) => (p.type === "tool-call" && JSON.stringify(p.input).length > BIG_INPUT ? { ...p, input: { omitted: "arguments left out" } } : p)) } as ModelMessage;
  }
  return m;
}

/**
 * Keeps the conversation under `maxChars`. Nothing changes while it fits, so provider prompt caches stay valid.
 * Past the budget: older turns lose their stale snapshots, long tool output and attachments; if that is not enough, the oldest turns go.
 * The last `keepTurns` turns are never touched (except by dropping, as a last resort when only they are left).
 */
export function compactHistory(messages: ModelMessage[], { maxChars, keepTurns = 2 }: { maxChars: number; keepTurns?: number }): ModelMessage[] {
  if (sizeOf(messages) <= maxChars) return messages;
  const starts = messages.flatMap((m, i) => (m.role === "user" ? [i] : []));
  const keepFrom = starts.length > keepTurns ? starts[starts.length - keepTurns] : 0;
  const out = messages.map((m, i) => (i < keepFrom ? shrink(stripUser(m)) : m));
  if (sizeOf(out) <= maxChars || starts.length <= 1) return out;
  for (let k = 1; k < starts.length; k++) {
    const rest = out.slice(starts[k]);
    if (k === starts.length - 1 || sizeOf(rest) + 100 <= maxChars) return [OMITTED_NOTE, ...rest];
  }
  return out;
}
