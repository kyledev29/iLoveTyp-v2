import { useSyncExternalStore } from "react";

/**
 * Downloads every file of this build into Cache Storage ("ilovetyp-<version>"), with byte progress.
 * The service worker (public build only) then serves them, so the app starts and runs offline.
 * Safe to call again: files that are already cached are skipped, so an interrupted download resumes.
 */
const PREFIX = "ilovetyp-";
const CONCURRENCY = 3;

interface Entry { url: string; size: number; hash: string }
interface Manifest { version: string; total: number; files: Entry[] }

export type OfflinePhase = "idle" | "checking" | "downloading" | "ready" | "error" | "unsupported";
export interface OfflineStatus {
  phase: OfflinePhase;
  loaded: number;
  total: number;
  version: string | null;
  error: "offline" | "network" | null;
}

let status: OfflineStatus = { phase: "idle", loaded: 0, total: 0, version: null, error: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<OfflineStatus>) => { status = { ...status, ...patch }; listeners.forEach((l) => l()); };
export const getOfflineStatus = () => status;
export function useOfflineStatus(): OfflineStatus {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getOfflineStatus);
}

export function offlineSupported(): boolean {
  return !import.meta.env.DEV && "serviceWorker" in navigator && "caches" in window && window.isSecureContext;
}

const root = () => new URL(import.meta.env.BASE_URL, location.href);
const abs = (rel: string) => new URL(rel, root()).href;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchManifest(): Promise<Manifest> {
  const res = await fetch(`${abs("precache-manifest.json")}?v=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`manifest ${res.status}`);
  return res.json();
}

async function previousCaches(current: string) {
  const out: { cache: Cache; manifest: Manifest }[] = [];
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === current) continue;
    const cache = await caches.open(name);
    const m = await cache.match(abs("precache-manifest.json"));
    if (m) try { out.push({ cache, manifest: await m.json() }); } catch { /* unreadable: ignore */ }
  }
  return out;
}

async function verifyResponse(res: Response, expectedHash: string): Promise<number> {
  const bytes = await res.clone().arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
  if (hash !== expectedHash) throw new Error(`Integrity check failed (expected ${expectedHash}, got ${hash})`);
  return bytes.byteLength;
}

async function fetchInto(cache: Cache, f: Entry, onBytes: (n: number) => void, cacheKey = abs(f.url)) {
  const url = abs(f.url);
  // Cloudflare Pages redirects /index.html to /. Fetch the canonical app root,
  // but keep the cache key as /index.html so the service worker can find it.
  const requestUrl = f.url === "index.html" ? root().href : url;
  for (let attempt = 0; ; attempt++) {
    let counted = 0;
    try {
      const requestOptions: RequestInit = { cache: "reload" };
      if (f.url === "index.html") requestOptions.redirect = "error";
      const res = await fetch(requestUrl, requestOptions);
      if (!res.ok) throw new Error(`${res.status} ${f.url}`);
      if (f.url === "index.html" && res.redirected) {
        throw new Error(`App shell unexpectedly redirected: ${res.url}`);
      }
      counted = await verifyResponse(res, f.hash);
      onBytes(counted);
      await cache.put(cacheKey, res);
      return;
    } catch (e) {
      if (counted) onBytes(-counted); // this attempt will be redone from zero
      if (attempt >= 2 || !navigator.onLine) throw e;
      await wait(600 * 2 ** attempt);
    }
  }
}

async function run() {
  set({ phase: "checking", error: null });
  let manifest: Manifest;
  try {
    manifest = await fetchManifest(); // offline, the service worker answers with the cached copy
  } catch {
    set({ phase: "error", error: navigator.onLine ? "network" : "offline" });
    return;
  }
  const name = PREFIX + manifest.version;
  const cache = await caches.open(name);
  const old = await previousCaches(name);

  let loaded = 0;
  const todo: Entry[] = [];
  for (const f of manifest.files) {
    const key = abs(f.url);
    const current = await cache.match(key);
    if (current) {
      try { loaded += await verifyResponse(current, f.hash); continue; }
      catch { await cache.delete(key); } // discard a truncated/stale entry instead of declaring offline ready
    }
    // Unchanged files (the engine wasm parts, fonts) are copied only after integrity validation.
    const prev = old.find((o) => o.manifest.files.some((p) => p.url === f.url && p.hash === f.hash));
    const hit = prev && (await prev.cache.match(key));
    if (hit) {
      try {
        loaded += await verifyResponse(hit, f.hash);
        await cache.put(key, hit);
        continue;
      } catch { /* refetch a damaged entry */ }
    }
    todo.push(f);
  }
  set({ phase: todo.length ? "downloading" : "checking", loaded, total: manifest.total, version: manifest.version, error: null });

  let failure: unknown = null;
  const queue = [...todo];
  const onBytes = (n: number) => { loaded += n; set({ loaded }); };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    for (let f = queue.shift(); f && !failure; f = queue.shift()) {
      try { await fetchInto(cache, f, onBytes, abs(f.url)); } catch (e) { failure = e; }
    }
  }));

  if (failure) {
    set({ phase: "error", error: navigator.onLine ? "network" : "offline" });
    return;
  }

  // The manifest goes in last: its presence marks this version as complete.
  await cache.put(abs("precache-manifest.json"), new Response(JSON.stringify(manifest), { headers: { "content-type": "application/json" } }));
  await deleteStaleCaches(name);
  set({ phase: "ready", loaded: manifest.total, total: manifest.total, version: manifest.version });
}

/** Asks the controlling service worker which version it serves. Returns null when there is
    no controller, or when it does not answer (a build older than this protocol). */
function workerVersion(timeoutMs = 1000): Promise<string | null> {
  const worker = navigator.serviceWorker.controller;
  if (!worker) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "ilovetyp:version") { cleanup(); resolve(String(e.data.version)); }
    };
    const cleanup = () => { clearTimeout(timer); navigator.serviceWorker.removeEventListener("message", onMessage); };
    const timer = setTimeout(() => { cleanup(); resolve(null); }, timeoutMs);
    navigator.serviceWorker.addEventListener("message", onMessage);
    worker.postMessage("ilovetyp:version");
  });
}

/** Deletes caches of other versions — but only when nothing still needs them. Deleting them
    while an older service worker still controls a page breaks that page's later offline
    requests (lazy chunks, engine wasm): the exact partial crash seen after deployments. */
async function deleteStaleCaches(current: string) {
  const worker = navigator.serviceWorker.controller;
  // No controller means no worker serves anything from those caches. A controller that
  // already serves this version no longer needs them either. Keep them in every other
  // case, including an older worker that cannot answer (a build before this protocol):
  // it may still be serving this page until it reloads.
  if (worker && (await workerVersion()) !== current) return;
  for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== current) await caches.delete(key);
}

/** Removes every iLoveTyp service worker registration and cache from this device — the
    repair step the Setup page runs before an update. User data (IndexedDB, OPFS, settings)
    is never touched. Returns whether anything was actually removed. */
export async function purgeAppCaches(): Promise<boolean> {
  let removed = false;
  try {
    const base = new URL(import.meta.env.BASE_URL, location.href).pathname;
    for (const reg of await navigator.serviceWorker.getRegistrations()) {
      // Only touch registrations inside this app's scope; other apps on the same origin keep theirs.
      if (!new URL(reg.scope).pathname.startsWith(base)) continue;
      if (await reg.unregister()) removed = true;
    }
  } catch { /* service workers unavailable: nothing to remove */ }
  try {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && (await caches.delete(key))) removed = true;
    }
  } catch { /* cache storage unavailable */ }
  return removed;
}

let running: Promise<void> | null = null;
/** Starts (or resumes) the download. Calling it while one is running returns the same promise. */
export function startOfflineDownload(): Promise<void> {
  if (!offlineSupported()) { set({ phase: "unsupported" }); return Promise.resolve(); }
  running ??= run().catch(() => set({ phase: "error", error: navigator.onLine ? "network" : "offline" })).finally(() => { running = null; });
  return running;
}
