import { useSyncExternalStore } from "react";
import type { Timeline } from "./controller";
import type { TimelineState } from "./types";

/** The timeline of the project that is open, for the panel. */
const EMPTY: TimelineState = { loaded: false, nodes: [], headId: null, dirty: false, busy: false };
let current: Timeline | null = null;
let unsubscribe: (() => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export function setTimeline(t: Timeline | null) {
  unsubscribe?.();
  current = t;
  unsubscribe = t ? t.subscribe(emit) : null;
  emit();
}
export const getTimeline = () => current;
export function useTimeline(): { state: TimelineState; timeline: Timeline | null } {
  const state = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => current?.getState() ?? EMPTY);
  return { state, timeline: current };
}
