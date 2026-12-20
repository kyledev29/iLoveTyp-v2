import { useSyncExternalStore } from "react";

export type ProviderId = "openai" | "anthropic" | "google" | "openrouter" | "openai-compatible";
export const PROVIDERS: { id: ProviderId; label: string; modelHint: string; needsUrl: boolean }[] = [
  { id: "openai", label: "OpenAI", modelHint: "gpt-4.1", needsUrl: false },
  { id: "anthropic", label: "Anthropic", modelHint: "claude-sonnet-4-5", needsUrl: false },
  { id: "google", label: "Google Gemini", modelHint: "gemini-2.5-pro", needsUrl: false },
  { id: "openrouter", label: "OpenRouter", modelHint: "anthropic/claude-sonnet-4.5", needsUrl: false },
  { id: "openai-compatible", label: "OpenAI-compatible (Ollama, LM Studio, …)", modelHint: "llama3.1", needsUrl: true },
];

/** One way to reach a model. The user brings the key; it never leaves this browser except in requests to the provider. */
export interface AiProfile {
  id: string;
  name: string;
  provider: ProviderId;
  apiKey: string;
  model: string;
  /** Only used by OpenAI-compatible endpoints (and optionally OpenAI proxies). */
  baseUrl: string;
}
export interface AiSettings {
  profiles: AiProfile[];
  activeId: string | null;
  /** Model calls ("rounds") one run may use before it pauses and asks whether to continue. */
  maxRounds: number;
}

const KEY = "ilovetyp.ai";
export const DEFAULT_MAX_ROUNDS = 5;
const DEFAULTS: AiSettings = { profiles: [], activeId: null, maxRounds: DEFAULT_MAX_ROUNDS };

export const clampRounds = (n: unknown) => { const v = Math.floor(Number(n)); return Number.isFinite(v) ? Math.min(30, Math.max(1, v)) : DEFAULT_MAX_ROUNDS; };

function load(): AiSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return DEFAULTS;
    const profiles: AiProfile[] = Array.isArray(raw.profiles) ? raw.profiles.filter((p: AiProfile) => p && typeof p.id === "string" && PROVIDERS.some((x) => x.id === p.provider)).map((p: AiProfile) => ({
      id: p.id, name: String(p.name ?? ""), provider: p.provider, apiKey: String(p.apiKey ?? ""), model: String(p.model ?? ""), baseUrl: String(p.baseUrl ?? ""),
    })) : [];
    const activeId = profiles.some((p) => p.id === raw.activeId) ? raw.activeId : profiles[0]?.id ?? null;
    return { profiles, activeId, maxRounds: clampRounds(raw.maxRounds ?? DEFAULT_MAX_ROUNDS) };
  } catch { return DEFAULTS; }
}

let state: AiSettings = typeof localStorage === "undefined" ? DEFAULTS : load();
const listeners = new Set<() => void>();
function commit(next: AiSettings) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage full or blocked: keep it in memory */ }
  listeners.forEach((f) => f());
}

export const getAiSettings = () => state;
export function useAiSettings(): AiSettings {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
}
export const setMaxRounds = (n: number) => commit({ ...state, maxRounds: clampRounds(n) });
export const setActiveProfile = (id: string) => commit({ ...state, activeId: id });
export function saveProfile(p: AiProfile) {
  const exists = state.profiles.some((x) => x.id === p.id);
  commit({ ...state, profiles: exists ? state.profiles.map((x) => (x.id === p.id ? p : x)) : [...state.profiles, p], activeId: state.activeId ?? p.id });
}
export function newProfile(provider: ProviderId = "openai"): AiProfile {
  return { id: crypto.randomUUID(), name: PROVIDERS.find((x) => x.id === provider)!.label, provider, apiKey: "", model: "", baseUrl: "" };
}
export function removeProfile(id: string) {
  const profiles = state.profiles.filter((p) => p.id !== id);
  commit({ ...state, profiles, activeId: state.activeId === id ? profiles[0]?.id ?? null : state.activeId });
}
export const activeProfile = (s: AiSettings = state) => s.profiles.find((p) => p.id === s.activeId) ?? null;

/** Enough to try a request: a model, and a key (a local server may do without one) or an address. */
export function isConfigured(p: AiProfile | null): p is AiProfile {
  if (!p || !p.model.trim()) return false;
  return p.provider === "openai-compatible" ? !!p.baseUrl.trim() : !!p.apiKey.trim();
}
