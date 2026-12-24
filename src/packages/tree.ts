import { useSyncExternalStore } from "react";
import { CATALOG_TTL_MS, RAW_URL, TREE_URL } from "./config";
import { kvGet, kvSet } from "./catalog";

/* ------------------------------ types ------------------------------ */
/**
 * The raw index: {"a2c-nums": {"0.0.1": ["LICENSE", "src/", "src/lib.typ", …]}}.
 * Files are paths relative to the package root; folder entries end with "/".
 */
export type RawTree = Record<string, Record<string, string[]>>;

/** One node of the rebuilt directory tree of a package. */
export interface SourceNode {
  name: string;
  /** Path relative to the package root; "" for the root itself. */
  path: string;
  kind: "file" | "dir";
  /** Children of a folder, folders first, alphabetical. Files have none. */
  children?: SourceNode[];
}

export interface TreeState {
  status: "idle" | "loading" | "ready" | "error";
  /** name -> version -> file list */
  tree: Map<string, Map<string, string[]>>;
  fetchedAt: number;
  refreshing: boolean;
  refreshError: "offline" | "failed" | null;
}

/* ------------------------------ normalization ------------------------------ */
function normalize(raw: unknown): Map<string, Map<string, string[]>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("The package file index has an unexpected format");
  const out = new Map<string, Map<string, string[]>>();
  for (const [name, versions] of Object.entries(raw as RawTree)) {
    if (!versions || typeof versions !== "object") continue;
    const vs = new Map<string, string[]>();
    for (const [version, files] of Object.entries(versions)) {
      if (!Array.isArray(files)) continue;
      const clean = files.filter((f): f is string => typeof f === "string" && !!f.trim());
      if (clean.length) vs.set(version, clean);
    }
    if (vs.size) out.set(name, vs);
  }
  return out;
}

/**
 * Rebuilds the directory tree of one package version from its flat file list.
 * Folder entries of the index ("src/", trailing slash) and parents implied by
 * file paths are merged; the root itself is not part of the result.
 */
export function buildSourceTree(files: string[]): SourceNode[] {
  const dirs = new Map<string, SourceNode>();
  const root: SourceNode[] = [];
  const parentOf = (path: string) => { const i = path.lastIndexOf("/"); return i === -1 ? "" : path.slice(0, i); };
  const dirOf = (path: string): SourceNode => {
    if (!path) return { name: "", path: "", kind: "dir", children: root };
    const hit = dirs.get(path);
    if (hit) return hit;
    const node: SourceNode = { name: path.slice(path.lastIndexOf("/") + 1), path, kind: "dir", children: [] };
    dirs.set(path, node);
    dirOf(parentOf(path)).children!.push(node);
    return node;
  };
  const seen = new Set<string>();
  for (const raw of files) {
    const path = raw.replace(/^\.\//, "").replace(/\/+$/, "");
    if (!path || path === "." || seen.has(path)) continue;
    seen.add(path);
    if (raw.endsWith("/")) dirOf(path);
    else dirOf(parentOf(path)).children!.push({ name: path.slice(path.lastIndexOf("/") + 1), path, kind: "file" });
  }
  const sort = (nodes: SourceNode[]): SourceNode[] =>
    (nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1))).map((n) => (n.children ? { ...n, children: sort(n.children) } : n));
  return sort(root);
}

/** The file list of one package version, empty when the index does not know it. */
export const filesOf = (tree: Map<string, Map<string, string[]>>, name: string, version: string): string[] => tree.get(name)?.get(version) ?? [];

/* ------------------------------ cache ------------------------------ */
const SCHEMA = 1;
interface Cached { schema: number; fetchedAt: number; raw: RawTree }
const memory = new Map<string, string>();
const keyOf = (name: string, version: string, path: string) => `pkgfile:${name}:${version}:${path}`;

/* ------------------------------ state ------------------------------ */
let state: TreeState = { status: "idle", tree: new Map(), fetchedAt: 0, refreshing: false, refreshError: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<TreeState>) => { state = { ...state, ...patch }; listeners.forEach((f) => f()); };

let started = false;
/** Reads the cached index first, then refreshes it from the network when it is stale and the device is online. */
export async function loadTree(force = false) {
  if (state.refreshing) return;
  if (!started) {
    started = true;
    set({ status: "loading" });
    try {
      const cached = await kvGet<Cached>("package-tree");
      if (cached?.schema === SCHEMA && cached.raw) {
        set({ status: "ready", tree: normalize(cached.raw), fetchedAt: cached.fetchedAt });
      }
    } catch { /* no cache */ }
  }
  const fresh = state.status === "ready" && Date.now() - state.fetchedAt < CATALOG_TTL_MS;
  if (fresh && !force) return;
  if (!navigator.onLine) { set({ status: state.status === "ready" ? "ready" : "error", refreshError: "offline" }); return; }

  set({ refreshing: true, refreshError: null });
  try {
    const res = await fetch(TREE_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = (await res.json()) as RawTree;
    const tree = normalize(raw);
    const fetchedAt = Date.now();
    set({ status: "ready", tree, fetchedAt, refreshing: false });
    void kvSet("package-tree", { schema: SCHEMA, fetchedAt, raw } satisfies Cached).catch(() => undefined);
  } catch {
    set({ refreshing: false, status: state.status === "ready" ? "ready" : "error", refreshError: navigator.onLine ? "failed" : "offline" });
  }
}

/** The file index as it is right now (for code outside React). */
export const getTree = () => state;
export function usePackageTree(): TreeState & { reload: () => void } {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => state,
  ) as TreeState & { reload: () => void };
}

/* ------------------------------ one file ------------------------------ */
const TEXT_MAX_BYTES = 2_000_000;
const urlOf = (name: string, version: string, path: string) => `${RAW_URL}/${encodeURIComponent(name)}/${encodeURIComponent(version)}/${path.split("/").map(encodeURIComponent).join("/")}`;

/** Fetches the raw bytes of one file of a package version from the registry source. */
async function fetchBytes(name: string, version: string, path: string): Promise<Uint8Array | null> {
  if (!navigator.onLine) throw new Error("you are offline");
  const res = await fetch(urlOf(name, version, path));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > TEXT_MAX_BYTES) throw new Error("the file is too large");
  return new Uint8Array(buf);
}

/**
 * The text of one file of a package version. Installed packages are read from
 * the stored archive (works offline); otherwise it comes from GitHub and is
 * remembered for offline use. Returns null when the file does not exist.
 */
export async function loadPackageFile(name: string, version: string, path: string): Promise<string | null> {
  const clean = path.replace(/^\.\//, "").replace(/\/+$/, "");
  if (!clean || clean.endsWith("/")) return null;
  const key = keyOf(name, version, clean);
  const hit = memory.get(key);
  if (hit !== undefined) return hit;

  // Installed (or previously downloaded) archives answer offline.
  try {
    const { getPackage } = await import("./store");
    const { gunzip, untar } = await import("./tar");
    const rec = await getPackage({ namespace: "preview", name, version });
    if (rec) {
      const want = clean.toLowerCase();
      const dec = new TextDecoder();
      for (const f of untar(await gunzip(rec.data))) {
        if (f.path.replace(/^\.\//, "").toLowerCase() === want) {
          memory.set(key, dec.decode(f.data));
          return memory.get(key)!;
        }
      }
    }
  } catch { /* fall through to the network */ }

  try {
    const cached = await kvGet<string>(key);
    if (typeof cached === "string") { memory.set(key, cached); return cached; }
  } catch { /* no cache */ }

  const bytes = await fetchBytes(name, version, clean);
  if (bytes === null) return null;
  const text = new TextDecoder().decode(bytes);
  memory.set(key, text);
  void kvSet(key, text).catch(() => undefined);
  return text;
}

/** Fetches one file as an object URL for the browser (pictures, previews). Caller revokes it. */
export async function loadPackageFileUrl(name: string, version: string, path: string): Promise<string | null> {
  const clean = path.replace(/^\.\//, "").replace(/\/+$/, "");
  const bytes = await fetchBytes(name, version, clean);
  return bytes === null ? null : URL.createObjectURL(new Blob([bytes as BlobPart]));
}

/** The raw link of a file, for "open on GitHub" buttons. */
export const packageFileUrl = (name: string, version: string, path: string) => urlOf(name, version, path);
