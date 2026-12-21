import { useSyncExternalStore } from "react";
import type { FixScope } from "./context";
import type { FileChange } from "./tracked";
import type { AgentEvent, RunError, RunStatus } from "./types";
import type { AgentMode } from "./skills/registry";

/** What the UI shows of the current run. It has no dependency on the AI SDK, so the editor can import it without loading it. */
export interface StepView {
  id: string;
  kind: "text" | "tool";
  text?: string;
  name?: string;
  input?: unknown;
  output?: string;
  failed?: boolean;
  done?: boolean;
}
export interface RunView {
  mode: AgentMode;
  scope: FixScope;
  status: RunStatus;
  round: number;
  maxRounds: number;
  steps: StepView[];
  summary: string;
  error?: RunError;
  changes: FileChange[];
  reverted: boolean;
  usage: { input: number; output: number };
}

/** Folds one agent event into the list of steps shown to the user (shared by Debug and Chat). */
export function reduceSteps(steps: StepView[], e: AgentEvent): StepView[] {
  switch (e.type) {
    case "text": {
      const last = steps.at(-1);
      if (last?.kind === "text") return [...steps.slice(0, -1), { ...last, text: (last.text ?? "") + e.delta }];
      return [...steps, { id: `t${steps.length}`, kind: "text", text: e.delta }];
    }
    case "tool-start": return steps.some((s) => s.id === e.id) ? steps : [...steps, { id: e.id, kind: "tool", name: e.name, done: false }];
    case "tool-input": return steps.map((s) => (s.id === e.id ? { ...s, input: e.partial } : s));
    case "tool-call": return steps.some((s) => s.id === e.id) ? steps.map((s) => (s.id === e.id ? { ...s, input: e.input } : s)) : [...steps, { id: e.id, kind: "tool", name: e.name, input: e.input, done: false }];
    case "tool-result": return steps.map((s) => (s.id === e.id ? { ...s, output: e.output, failed: e.failed, done: true } : s));
    default: return steps;
  }
}

/** What the running session offers to the buttons of the UI. */
export interface RunHandle { abort(): void; revert(): Promise<void>; resume(): Promise<void> }

let view: RunView | null = null;
let handle: RunHandle | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export const getRun = () => view;
export const replaceRun = (v: RunView | null) => { view = v; emit(); };
export const patchRun = (patch: Partial<RunView>) => { if (view) { view = { ...view, ...patch }; emit(); } };
export const setHandle = (h: RunHandle | null) => { handle = h; };

export function useAgentRun(): RunView | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => view);
}

export const stopRun = () => handle?.abort();
/** After the round limit: run again with the same conversation. */
export const continueRun = async () => { if (view?.status === "limit") await handle?.resume(); };
/** Puts every file the agent touched back as it was before the run. */
export const revertRun = async () => { if (view && view.status !== "running") await handle?.revert(); };
export function dismissRun() { if (view?.status !== "running") { handle = null; replaceRun(null); } }
/** Stops whatever is running and forgets it (the editor was closed). */
export function resetRun() { handle?.abort(); handle = null; replaceRun(null); }
