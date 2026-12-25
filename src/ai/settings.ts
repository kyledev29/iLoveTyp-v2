import { useSyncExternalStore } from "react";

export type ProviderId = "openai" | "anthropic" | "google" | "openrouter" | "openai-compatible";
export const PROVIDERS: { id: ProviderId; label: string; modelHint: string; needsUrl: boolean; /** The address filled in when this provider is chosen (the user may change it). */ baseUrl: string; /** Whether the usual models of this provider take pictures and PDFs (the default of the two switches of a profile). */ files: boolean }[] = [
  { id: "openai", label: "OpenAI", modelHint: "gpt-4.1", needsUrl: false, baseUrl: "https://api.openai.com/v1", files: true },
  { id: "anthropic", label: "Anthropic", modelHint: "claude-sonnet-4-5", needsUrl: false, baseUrl: "https://api.anthropic.com/v1", files: true },
  { id: "google", label: "Google Gemini", modelHint: "gemini-2.5-pro", needsUrl: false, baseUrl: "https://generativelanguage.googleapis.com/v1beta", files: true },
  { id: "openrouter", label: "OpenRouter", modelHint: "anthropic/claude-sonnet-4.5", needsUrl: false, baseUrl: "https://openrouter.ai/api/v1", files: false },
  { id: "openai-compatible", label: "OpenAI-compatible (Ollama, LM Studio, …)", modelHint: "llama3.1", needsUrl: true, baseUrl: "http://localhost:11434/v1", files: false },
];

/** How hard the model thinks before it answers: the values of the AI SDK's `reasoning` option. */
export const EFFORTS = ["provider-default", "none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/** One way to reach a model. The user brings the key; it never leaves this browser except in requests to the provider. */
export interface AiProfile {
  id: string;
  name: string;
  provider: ProviderId;
  apiKey: string;
  model: string;
  /** Only used by OpenAI-compatible endpoints (and optionally OpenAI proxies). */
  baseUrl: string;
  /** The model accepts pictures / PDFs as they are. When off, a PDF is turned into text first and a picture is refused. */
  acceptsImages: boolean;
  acceptsPdf: boolean;
}
export interface AiSettings {
  profiles: AiProfile[];
  activeId: string | null;
  /** Show the model's edits in the editor as they are written (otherwise each edit lands as one block). */
  streamEdits: boolean;
  /** "provider-default" sends nothing and leaves it to the provider; "none" asks for the fastest answers. */
  effort: Effort;
  /** Extra rules the user wants the assistant to follow in every project. */
  customInstructions: string;
}

const KEY = "ilovetyp.ai";
const DEFAULTS: AiSettings = { profiles: [], activeId: null, streamEdits: true, effort: "provider-default", customInstructions: "" };

function load(): AiSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return DEFAULTS;
    const profiles: AiProfile[] = Array.isArray(raw.profiles) ? raw.profiles.filter((p: AiProfile) => p && typeof p.id === "string" && PROVIDERS.some((x) => x.id === p.provider)).map((p: AiProfile) => ({
      id: p.id, name: String(p.name ?? ""), provider: p.provider, apiKey: String(p.apiKey ?? ""), model: String(p.model ?? ""), baseUrl: String(p.baseUrl ?? "") || (p.provider === "openai-compatible" ? "" : PROVIDERS.find((x) => x.id === p.provider)!.baseUrl),
      acceptsImages: typeof p.acceptsImages === "boolean" ? p.acceptsImages : PROVIDERS.find((x) => x.id === p.provider)!.files,
      acceptsPdf: typeof p.acceptsPdf === "boolean" ? p.acceptsPdf : PROVIDERS.find((x) => x.id === p.provider)!.files,
    })) : [];
    const activeId = profiles.some((p) => p.id === raw.activeId) ? raw.activeId : profiles[0]?.id ?? null;
    return { profiles, activeId, effort: EFFORTS.includes(raw.effort) ? raw.effort : "provider-default", streamEdits: raw.streamEdits !== false, customInstructions: typeof raw.customInstructions === "string" ? raw.customInstructions.slice(0, 4000) : "" };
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
export const setStreamEdits = (v: boolean) => commit({ ...state, streamEdits: v });
export const setEffort = (effort: Effort) => commit({ ...state, effort });
export const setCustomInstructions = (v: string) => commit({ ...state, customInstructions: v.slice(0, 4000) });
export const setActiveProfile = (id: string) => commit({ ...state, activeId: id });
export function saveProfile(p: AiProfile) {
  const exists = state.profiles.some((x) => x.id === p.id);
  commit({ ...state, profiles: exists ? state.profiles.map((x) => (x.id === p.id ? p : x)) : [...state.profiles, p], activeId: state.activeId ?? p.id });
}
export function newProfile(provider: ProviderId = "openai"): AiProfile {
  const meta = PROVIDERS.find((x) => x.id === provider)!;
  return { id: crypto.randomUUID(), name: meta.label, provider, apiKey: "", model: "", baseUrl: meta.baseUrl, acceptsImages: meta.files, acceptsPdf: meta.files };
}
export function removeProfile(id: string) {
  const profiles = state.profiles.filter((p) => p.id !== id);
  commit({ ...state, profiles, activeId: state.activeId === id ? profiles[0]?.id ?? null : state.activeId });
}
export const activeProfile = (s: AiSettings = state) => s.profiles.find((p) => p.id === s.activeId) ?? null;

/** The address a provider listens on unless the user changes it. */
export const defaultBaseUrl = (provider: ProviderId) => PROVIDERS.find((x) => x.id === provider)!.baseUrl;

/** Enough to try a request: a model, and a key (a local server may do without one) or an address. */
export function isConfigured(p: AiProfile | null): p is AiProfile {
  if (!p || !p.model.trim()) return false;
  return p.provider === "openai-compatible" ? !!p.baseUrl.trim() : !!p.apiKey.trim();
}
