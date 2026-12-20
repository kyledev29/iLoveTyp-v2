/** Offline package store (IndexedDB). Works on the main thread and in workers. */
export interface PkgSpec {
  namespace: string;
  name: string;
  version: string;
}
/** "manual": the person installed it. "auto": the editor downloaded it because a document imports it. */
export type PkgOrigin = "manual" | "auto";
export interface PkgRecord {
  key: string;
  spec: PkgSpec;
  data: Uint8Array; // .tar.gz exactly as published
  size: number;
  installedAt: number;
  /** Missing on records written by older versions: those count as "auto". */
  origin?: PkgOrigin;
  /** Packages this one imports. Missing until first computed. */
  deps?: PkgSpec[];
}

export const specKey = (s: PkgSpec) => `@${s.namespace}/${s.name}:${s.version}`;

let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("ilovetyp-packages", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("tars", { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
  });
  return dbp;
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction("tars", mode).objectStore("tars"));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/* ---- change notifications: the compiler worker downloads packages too, so the UI must hear about it ---- */
const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("ilovetyp-packages") : null;
channel?.addEventListener("message", () => listeners.forEach((f) => f()));
function notify() {
  listeners.forEach((f) => f());
  channel?.postMessage("changed");
}
/** Calls `cb` whenever the store changes, in this thread or in another one. Returns an unsubscribe function. */
export function onPackagesChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export const getPackage = (spec: PkgSpec) => run<PkgRecord | undefined>("readonly", (s) => s.get(specKey(spec)));
export const listPackages = () => run<PkgRecord[]>("readonly", (s) => s.getAll());
export type PkgMeta = Omit<PkgRecord, "data">;
export async function removePackage(spec: PkgSpec) {
  await run("readwrite", (s) => s.delete(specKey(spec)));
  notify();
}

export interface PutOptions { origin?: PkgOrigin; deps?: PkgSpec[] }
export async function putPackage(spec: PkgSpec, data: Uint8Array, opts: PutOptions = {}) {
  const prev = await getPackage(spec);
  // Never downgrade a package the person installed on purpose.
  const origin: PkgOrigin = prev?.origin === "manual" ? "manual" : opts.origin ?? "auto";
  const record: PkgRecord = {
    key: specKey(spec), spec, data, size: data.byteLength,
    installedAt: prev?.installedAt ?? Date.now(), origin, deps: opts.deps ?? prev?.deps,
  };
  await run("readwrite", (s) => s.put(record));
  notify();
}

/** Updates metadata of a stored package without touching its archive. */
export async function patchPackage(spec: PkgSpec, patch: Partial<Pick<PkgRecord, "origin" | "deps">>) {
  const prev = await getPackage(spec);
  if (!prev) return;
  await run("readwrite", (s) => s.put({ ...prev, ...patch }));
  notify();
}
