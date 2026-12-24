import { useSyncExternalStore } from "react";
import type { AttachErrorCode, AttachKind, Prepared } from "./attachments";
import { readStored } from "./chatDb";
import type { SendRequest } from "./chatRunner";
import { reduceSteps, type StepView } from "./store";
import type { FileChange } from "./tracked";
import type { RunError, RunStatus } from "./types";

/** State of the chat sidebar. It has no dependency on the AI SDK; the runner is loaded when the first message is sent. */
export interface AttachmentView { name: string; kind: AttachKind }
export interface Turn {
  id: string;
  /** What the user typed. */
  text: string;
  attachments: AttachmentView[];
  mentions: string[];
  steps: StepView[];
  status: RunStatus;
  round: number;
  /** The plan file of a planned task. */
  plan?: string;
  error?: RunError;
  changes: FileChange[];
  reverted: boolean;
  usage: { input: number; output: number };
  at: number;
}
/** A file chosen in the composer, being read or ready to be sent. */
export interface Pending { id: string; name: string; state: "reading" | "ready" | "error"; prepared?: Prepared; error?: { code: AttachErrorCode; detail: string } }
export interface ChatState {
  projectId: string | null;
  loaded: boolean;
  turns: Turn[];
  /** The model's side of the conversation (opaque here). */
  history: unknown[];
  /** The turn that can still be continued or undone (only the last one of this session). */
  live: string | null;
  draft: string;
  pending: Pending[];
}

const EMPTY: ChatState = { projectId: null, loaded: false, turns: [], history: [], live: null, draft: "", pending: [] };
let state: ChatState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export const getChat = () => state;
export function useChat(): ChatState {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
}
export const setChat = (patch: Partial<ChatState> | ((s: ChatState) => Partial<ChatState>)) => { state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }; emit(); };
export const patchTurn = (id: string, patch: Partial<Turn> | ((t: Turn) => Partial<Turn>)) =>
  setChat((s) => ({ turns: s.turns.map((t) => (t.id === id ? { ...t, ...(typeof patch === "function" ? patch(t) : patch) } : t)) }));
export const applyToTurn = (id: string, e: Parameters<typeof reduceSteps>[1]) => patchTurn(id, (t) => ({ steps: reduceSteps(t.steps, e) }));

export const isChatRunning = (s: ChatState = state) => s.turns.at(-1)?.status === "running";

/** What the sidebar's buttons call while a turn is live. */
export interface ChatHandle { abort(): void; resume(): Promise<void>; undo(): Promise<void> }
let handle: ChatHandle | null = null;
export const setChatHandle = (h: ChatHandle | null) => { handle = h; };
export const stopChat = () => handle?.abort();
/** Resumes a paused run, or starts a plan the user has reviewed. */
export const continueChat = async () => { const s = state.turns.find((t) => t.id === state.live)?.status; if (s === "limit" || s === "review") await handle?.resume(); };
export const undoLastTurn = async () => { if (!isChatRunning()) await handle?.undo(); };

/** Shows the chat of a project: the saved one, or an empty one. */
export async function loadChatFor(projectId: string): Promise<void> {
  if (state.projectId === projectId) return;
  stopChat();
  setChatHandle(null);
  state = { ...EMPTY, projectId };
  emit();
  const stored = await readStored(projectId);
  if (state.projectId !== projectId) return; // another project was opened meanwhile
  setChat({ loaded: true, history: stored?.history ?? [], turns: (stored?.turns ?? []).map((t) => (t.status === "running" ? { ...t, status: "aborted" as const } : t)) });
}
/** Leaves the project: stops a running turn and forgets the state (the saved chat stays on disk). */
export function resetChat() {
  stopChat();
  setChatHandle(null);
  state = EMPTY;
  emit();
}

export const sendChat = async (req: SendRequest) => (await import("./chatRunner")).sendMessage(req);
export const clearChat = async () => (await import("./chatRunner")).newChat();
