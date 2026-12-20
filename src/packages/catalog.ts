import { useEffect, useSyncExternalStore } from "react";
import { CATALOG_TTL_MS, CATALOG_URL, RAW_URL } from "./config";

/* ------------------------------ types ------------------------------ */
interface RawEntry {
  name?: string; version?: string; last_updated?: string | null; authors?: string[] | null; license?: string | null;
  description?: string | null; homepage?: string | null; repository?: string | null; keywords?: string[] | null;
  categories?: string[] | null; disciplines?: string[] | null; thumbnail?: string | null;
  template?: { path?: string | null; entrypoint?: string | null } | null;
}

/** Where a template package keeps the files of a new project. */
export interface TemplateInfo {
  /** Folder inside the package, "" for the package root. */
  path: string;
  /** File the project starts with, relative to `path`. */
  entrypoint: string;
}

export interface CatalogEntry {
  name: string;
  version: string;
  /** Milliseconds since epoch; 0 when unknown. */
  updatedAt: number;
  authors: string[];
  license: string;
  description: string;
  homepage: string | null;
  repository: string | null;
  keywords: string[];
  categories: string[];
  disciplines: string[];
  thumbnail: string | null;
  /** Set for packages that can start a project. */
  template: TemplateInfo | null;
  kind: "package" | "template";
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);
const relPath = (v: unknown) => {
  const p = typeof v === "string" ? v.trim().replace(/^(\.?\/)+/, "").replace(/\/+$/, "") : "";
  return p === "." ? "" : p;
};
function template(v: RawEntry["template"]): TemplateInfo | null {
  if (!v || typeof v !== "object") return null;
  return { path: relPath(v.path), entrypoint: relPath(v.entrypoint) || "main.typ" };
}
const link = (v: unknown) => (typeof v === "string" && /^https?:\/\//i.test(v) ? v : null);

function normalize(raw: unknown): CatalogEntry[] {
  if (!Array.isArray(raw)) throw new Error("The package index has an unexpected format");
  const best = new Map<string, CatalogEntry>();
  for (const r of raw as RawEntry[]) {
    if (!r || typeof r.name !== "string" || typeof r.version !== "string") continue;
    const e: CatalogEntry = {
      name: r.name, version: r.version,
      updatedAt: r.last_updated ? Date.parse(r.last_updated) || 0 : 0,
      authors: strings(r.authors), license: r.license ?? "", description: (r.description ?? "").trim(),
      homepage: link(r.homepage), repository: link(r.repository),
      keywords: strings(r.keywords), categories: strings(r.categories).map((c) => c.toLowerCase()), disciplines: strings(r.disciplines).map((c) => c.toLowerCase()),
      thumbnail: typeof r.thumbnail === "string" && r.thumbnail ? r.thumbnail : null,
      template: template(r.template),
      kind: "package",
    };
    if (e.template) e.kind = "template";
    const prev = best.get(e.name);
    if (!prev || e.updatedAt >= prev.updatedAt) best.set(e.name, e); // a name appears once: keep the newest
  }
  return [...best.values()];
}

export const thumbnailUrl = (e: Pick<CatalogEntry, "name" | "version" | "thumbnail">) =>
  !e.thumbnail ? null : /^https?:\/\//i.test(e.thumbnail) ? e.thumbnail : `${RAW_URL}/${e.name}/${e.version}/${e.thumbnail.replace(/^\.?\//, "")}`;

/* ------------------------------ cache (IndexedDB) ------------------------------ */
/** Bump when the shape of CatalogEntry changes: older cached copies are then ignored. */
const SCHEMA = 2;
interface Cached { schema: number; fetchedAt: number; entries: CatalogEntry[] }
let dbp: Promise<IDBDatabase> | null = null;
const open = () => (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open("ilovetyp-catalog", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("kv");
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => { dbp = null; reject(req.error); };
}));
async function kv<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => { const r = fn(db.transaction("kv", mode).objectStore("kv")); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
export const kvGet = <T,>(key: string) => kv<T | undefined>("readonly", (s) => s.get(key));
export const kvSet = (key: string, value: unknown) => kv("readwrite", (s) => s.put(value, key));

/* ------------------------------ state ------------------------------ */
export interface CatalogState {
  status: "idle" | "loading" | "ready" | "error";
  entries: CatalogEntry[];
  byName: Map<string, CatalogEntry>;
  fetchedAt: number;
  refreshing: boolean;
  /** Set when the network refresh failed (the cached copy, if any, is still shown). */
  refreshError: "offline" | "failed" | null;
}

let state: CatalogState = { status: "idle", entries: [], byName: new Map(), fetchedAt: 0, refreshing: false, refreshError: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<CatalogState>) => { state = { ...state, ...patch }; listeners.forEach((f) => f()); };
const withEntries = (entries: CatalogEntry[], fetchedAt: number): Partial<CatalogState> =>
  ({ status: "ready", entries, byName: new Map(entries.map((e) => [e.name, e])), fetchedAt });

let started = false;
/** Reads the cached catalog first, then refreshes it from the network when it is stale and the device is online. */
export async function loadCatalog(force = false) {
  if (state.refreshing) return;
  if (!started) {
    started = true;
    set({ status: "loading" });
    try {
      const cached = await kvGet<Cached>("catalog");
      if (cached?.schema === SCHEMA && cached.entries?.length) set(withEntries(cached.entries, cached.fetchedAt));
    } catch { /* no cache */ }
  }
  const fresh = state.status === "ready" && Date.now() - state.fetchedAt < CATALOG_TTL_MS;
  if (fresh && !force) return;
  if (!navigator.onLine) { set({ status: state.status === "ready" ? "ready" : "error", refreshError: "offline" }); return; }

  set({ refreshing: true, refreshError: null });
  try {
    const res = await fetch(CATALOG_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const entries = normalize(await res.json());
    const fetchedAt = Date.now();
    set({ ...withEntries(entries, fetchedAt), refreshing: false });
    void kvSet("catalog", { schema: SCHEMA, fetchedAt, entries } satisfies Cached).catch(() => undefined);
  } catch {
    set({ refreshing: false, status: state.status === "ready" ? "ready" : "error", refreshError: navigator.onLine ? "failed" : "offline" });
  }
}

/** The package catalog (cached for offline use, refreshed in the background). */
/** The catalog as it is right now (for code outside React). */
export const getCatalog = () => state;
export function useCatalog(): CatalogState & { reload: () => void } {
  const s = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
  useEffect(() => { void loadCatalog(); }, []);
  return { ...s, reload: () => void loadCatalog(true) };
}

/* ------------------------------ search ------------------------------ */
export function searchEntries(entries: CatalogEntry[], query: string): CatalogEntry[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return entries;
  const scored: [CatalogEntry, number][] = [];
  for (const e of entries) {
    const name = e.name.toLowerCase();
    const kw = e.keywords.map((k) => k.toLowerCase());
    const desc = e.description.toLowerCase();
    const other = `${e.authors.join(" ")} ${e.categories.join(" ")} ${e.disciplines.join(" ")}`.toLowerCase();
    let total = 0;
    let ok = true;
    for (const t of tokens) {
      let s = 0;
      if (name === t) s = 100; else if (name.startsWith(t)) s = 60; else if (name.includes(t)) s = 40;
      if (kw.includes(t)) s = Math.max(s, 30); else if (kw.some((k) => k.includes(t))) s = Math.max(s, 15);
      if (desc.includes(t)) s = Math.max(s, 10);
      if (other.includes(t)) s = Math.max(s, 5);
      if (!s) { ok = false; break; }
      total += s;
    }
    if (ok) scored.push([e, total]);
  }
  return scored.sort((a, b) => b[1] - a[1] || b[0].updatedAt - a[0].updatedAt).map(([e]) => e);
}
