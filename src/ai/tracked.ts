import type { FileData } from "../compiler/protocol";
import type { AgentWorkspace } from "./types";

export interface FileChange { path: string; created: boolean; deleted: boolean; added: number; removed: number; /** Not a text file: no line counts. */ binary?: boolean }

/** Lines added/removed between two texts (common prefix and suffix are ignored; good enough for a summary chip). */
export function lineStats(before: string, after: string): { added: number; removed: number } {
  const a = before.split("\n"), b = after.split("\n");
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { added: b.length - s - e, removed: a.length - s - e };
}

export function sameData(a: FileData | null, b: FileData | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a === "string" || typeof b === "string") return false;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

const under = (p: string, root: string) => p === root || p.startsWith(root + "/");
const parentsOf = (p: string) => { const out: string[] = []; for (let i = p.indexOf("/"); i !== -1; i = p.indexOf("/", i + 1)) out.push(p.slice(0, i)); return out; };

/**
 * Wraps a workspace and remembers the first state of every file and folder the agent touches (creating, editing, moving,
 * copying or deleting, text or binary), so the run can show what changed and be undone as a whole.
 */
export function trackWorkspace(ws: AgentWorkspace) {
  const original = new Map<string, FileData | null>();
  const dirExisted = new Map<string, boolean>();
  const rememberDir = (p: string) => { if (!dirExisted.has(p)) dirExisted.set(p, ws.dirs().includes(p)); };
  // Writing into a folder that does not exist creates it too, so the folders above a file are remembered with it.
  const remember = (p: string) => {
    for (const d of parentsOf(p)) rememberDir(d);
    if (!original.has(p)) { const d = ws.readData(p); original.set(p, d === null ? null : typeof d === "string" ? d : d.slice()); }
  };
  const wrapped: AgentWorkspace = {
    ...ws,
    files: () => ws.files(),
    dirs: () => ws.dirs(),
    readText: (p) => ws.readText(p),
    readData: (p) => ws.readData(p),
    writeText: async (p, t) => { remember(p); await ws.writeText(p, t); },
    writeData: async (p, d) => { remember(p); await ws.writeData(p, d); },
    createDir: async (p) => { for (const d of [...parentsOf(p), p]) rememberDir(d); await ws.createDir(p); },
    remove: async (p) => {
      for (const f of ws.files()) if (under(f.path, p)) remember(f.path);
      for (const d of ws.dirs()) if (under(d, p)) rememberDir(d);
      await ws.remove(p);
    },
    compile: () => ws.compile(),
    entry: () => ws.entry(),
    active: () => ws.active(),
    setEntry: ws.setEntry ? (p) => ws.setEntry!(p) : undefined,
    editor: ws.editor ? () => ws.editor!() : undefined,
    show: ws.show ? (p, l) => ws.show!(p, l) : undefined,
    stream: ws.stream ? {
      begin: async (p) => { remember(p); await ws.stream!.begin(p); },
      update: (p, t) => ws.stream!.update(p, t),
      end: (p) => ws.stream!.end(p),
    } : undefined,
  };
  const changes = (): FileChange[] => {
    const out: FileChange[] = [];
    for (const [path, before] of original) {
      const after = ws.readData(path);
      if (sameData(before, after)) continue;
      const text = (before === null || typeof before === "string") && (after === null || typeof after === "string");
      const { added, removed } = text ? lineStats((before as string | null) ?? "", (after as string | null) ?? "") : { added: 0, removed: 0 };
      out.push({ path, created: before === null, deleted: after === null, added, removed, ...(text ? {} : { binary: true }) });
    }
    return out;
  };
  /** Puts every touched file and folder back as it was before the run. */
  const revert = async () => {
    for (const [path, before] of original) {
      if (sameData(ws.readData(path), before)) continue;
      if (before === null) await ws.remove(path); else await ws.writeData(path, before);
    }
    // Folders: bring back the ones that were deleted (parents first) and remove the ones that were created (children first).
    const list = [...dirExisted].sort((a, b) => a[0].split("/").length - b[0].split("/").length);
    for (const [dir, existed] of list) if (existed && !ws.dirs().includes(dir)) await ws.createDir(dir);
    for (const [dir, existed] of list.reverse()) if (!existed && ws.dirs().includes(dir)) await ws.remove(dir);
    original.clear();
    dirExisted.clear();
  };
  return { ws: wrapped, changes, revert };
}
export type TrackedWorkspace = ReturnType<typeof trackWorkspace>;
