import { useSyncExternalStore } from "react";
import { DownloadError, downloadTarball } from "./download";
import { importsInside } from "./deps";
import { getPackage, listPackages, onPackagesChanged, patchPackage, putPackage, removePackage, specKey, type PkgMeta, type PkgRecord, type PkgSpec } from "./store";

/* ------------------------------ install tasks ------------------------------ */
export interface Task {
  phase: "downloading" | "error";
  received: number;
  total: number;
  /** What is being fetched right now (the package itself, or one of its dependencies). */
  current: string;
  error?: string;
}

const tasks = new Map<string, Task>();
const inflight = new Map<string, Promise<void>>();
const taskListeners = new Set<() => void>();
let taskVersion = 0;
const emitTasks = () => { taskVersion++; taskListeners.forEach((f) => f()); };
const subscribeTasks = (cb: () => void) => { taskListeners.add(cb); return () => { taskListeners.delete(cb); }; };

/** Live state of an install in progress (or the last failed one) for `spec`. */
export function useTask(spec: PkgSpec | null): Task | undefined {
  useSyncExternalStore(subscribeTasks, () => taskVersion);
  return spec ? tasks.get(specKey(spec)) : undefined;
}

const describe = (e: unknown) =>
  e instanceof DownloadError ? e.message : e instanceof Error ? e.message : String(e);

/**
 * Installs a package and every package it imports. The package itself becomes "manual";
 * its dependencies are kept as "auto". Safe to call twice for the same package.
 */
export function installPackage(spec: PkgSpec): Promise<void> {
  const key = specKey(spec);
  const running = inflight.get(key);
  if (running) return running;

  const job = (async () => {
    tasks.set(key, { phase: "downloading", received: 0, total: 0, current: key });
    emitTasks();
    try {
      const queue: { spec: PkgSpec; origin: "manual" | "auto" }[] = [{ spec, origin: "manual" }];
      const seen = new Set<string>();
      const failed: string[] = [];
      while (queue.length) {
        const { spec: s, origin } = queue.shift()!;
        const k = specKey(s);
        if (seen.has(k)) continue;
        seen.add(k);

        let rec = await getPackage(s);
        if (!rec) {
          const onRoot = k === key;
          try {
            const data = await downloadTarball(s, (received, total) => {
              tasks.set(key, { phase: "downloading", received, total, current: k });
              if (onRoot) emitTasks();
            });
            const deps = await importsInside(data).catch(() => undefined);
            await putPackage(s, data, { origin, deps });
            rec = await getPackage(s);
          } catch (e) {
            if (onRoot) throw e;
            failed.push(`${k} (${describe(e)})`);
            continue;
          }
        } else if (origin === "manual" && rec.origin !== "manual") {
          await patchPackage(s, { origin: "manual" });
        }
        if (!rec) continue;
        let deps = rec.deps;
        if (!deps) { deps = await importsInside(rec.data).catch(() => undefined); if (deps) await patchPackage(s, { deps }); }
        for (const d of deps ?? []) if (d.namespace === "preview") queue.push({ spec: d, origin: "auto" });
      }
      if (failed.length) throw new Error(`Installed, but these dependencies could not be downloaded: ${failed.join(", ")}`);
      tasks.delete(key);
    } catch (e) {
      tasks.set(key, { phase: "error", received: 0, total: 0, current: key, error: describe(e) });
      throw e;
    } finally {
      inflight.delete(key);
      emitTasks();
    }
  })();
  inflight.set(key, job);
  return job;
}

export function dismissTask(spec: PkgSpec) { if (tasks.delete(specKey(spec))) emitTasks(); }

/* ------------------------------ installed packages ------------------------------ */
export const isManual = (r: Pick<PkgRecord, "origin">) => r.origin === "manual";

/* One shared, metadata-only view of the store: hundreds of cards can read it without touching IndexedDB again. */
export interface InstalledState { records: PkgMeta[]; index: Map<string, PkgMeta>; loading: boolean }
let installed: InstalledState = { records: [], index: new Map(), loading: true };
const installedListeners = new Set<() => void>();
let installedStarted = false;
let refreshTimer = 0;

function refreshInstalled() {
  listPackages().then((all) => {
    const records: PkgMeta[] = all
      .map(({ data: _data, ...meta }) => meta)
      .sort((a, b) => a.spec.name.localeCompare(b.spec.name) || cmpVersion(b.spec.version, a.spec.version));
    installed = { records, index: new Map(records.map((r) => [r.key, r])), loading: false };
    installedListeners.forEach((f) => f());
  }, () => {
    installed = { records: [], index: new Map(), loading: false };
    installedListeners.forEach((f) => f());
  });
}
function startInstalled() {
  if (installedStarted) return;
  installedStarted = true;
  refreshInstalled();
  // Several writes in a row (a package and its dependencies) collapse into one refresh.
  onPackagesChanged(() => { window.clearTimeout(refreshTimer); refreshTimer = window.setTimeout(refreshInstalled, 80); });
}

/** Every stored package (without the archives). Updates when the store changes, also when the compiler downloads one. */
export function useInstalled(): InstalledState {
  return useSyncExternalStore(
    (cb) => { startInstalled(); installedListeners.add(cb); return () => { installedListeners.delete(cb); }; },
    () => installed,
  );
}

/** Computes (and stores) the dependency list of records written before dependencies were tracked. */
export async function backfillDeps(records: PkgMeta[]) {
  for (const r of records) {
    if (r.deps) continue;
    try {
      const full = await getPackage(r.spec);
      if (full) await patchPackage(r.spec, { deps: await importsInside(full.data) });
    } catch { /* corrupt archive */ }
  }
}

/** Stored packages that import `spec`. */
export const dependentsOf = (records: PkgMeta[], spec: PkgSpec) =>
  records.filter((r) => r.deps?.some((d) => specKey(d) === specKey(spec)));

export async function uninstall(spec: PkgSpec) { await removePackage(spec); }

/** Removes every package that was only cached automatically. Returns how many were removed. */
export async function clearAutoCache(records: PkgMeta[]) {
  const doomed = records.filter((r) => !isManual(r));
  for (const r of doomed) await removePackage(r.spec);
  return doomed.length;
}

/* ------------------------------ versions ------------------------------ */
export function cmpVersion(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** `#import` line for a package, as it would be typed in a document. */
export const importLine = (s: Pick<PkgSpec, "name" | "version">) => `#import "@preview/${s.name}:${s.version}": *`;

/** Tracks navigator.onLine. */
export function useOnline() {
  return useSyncExternalStore(
    (cb) => { addEventListener("online", cb); addEventListener("offline", cb); return () => { removeEventListener("online", cb); removeEventListener("offline", cb); }; },
    () => navigator.onLine,
  );
}
