import { useSyncExternalStore } from "react";

/** One AI run at a time: two agents editing the same project would trample each other. */
export type Owner = "debug" | "chat";
let owner: Owner | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export const currentOwner = () => owner;
export function acquire(who: Owner): boolean {
  if (owner) return false;
  owner = who;
  emit();
  return true;
}
export function release(who: Owner) {
  if (owner === who) { owner = null; emit(); }
}
export const useAiOwner = (): Owner | null => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => owner);
