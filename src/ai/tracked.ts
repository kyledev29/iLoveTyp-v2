import type { AgentWorkspace } from "./types";

export interface FileChange { path: string; created: boolean; deleted: boolean; added: number; removed: number }

/** Lines added/removed between two texts (common prefix and suffix are ignored; good enough for a summary chip). */
export function lineStats(before: string, after: string): { added: number; removed: number } {
  const a = before.split("\n"), b = after.split("\n");
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { added: b.length - s - e, removed: a.length - s - e };
}

/**
 * Wraps a workspace and remembers the first text of every file the agent touches,
 * so the run can show what changed and be undone as a whole.
 */
export function trackWorkspace(ws: AgentWorkspace) {
  const original = new Map<string, string | null>();
  const remember = (p: string) => { if (!original.has(p)) original.set(p, ws.readText(p)); };
  const wrapped: AgentWorkspace = {
    ...ws,
    files: () => ws.files(),
    readText: (p) => ws.readText(p),
    writeText: async (p, t) => { remember(p); await ws.writeText(p, t); },
    remove: async (p) => { remember(p); await ws.remove(p); },
    compile: () => ws.compile(),
    entry: () => ws.entry(),
    active: () => ws.active(),
    editor: ws.editor ? () => ws.editor!() : undefined,
    stream: ws.stream ? {
      begin: async (p) => { remember(p); await ws.stream!.begin(p); },
      update: (p, t) => ws.stream!.update(p, t),
      end: (p) => ws.stream!.end(p),
    } : undefined,
  };
  const changes = (): FileChange[] => {
    const out: FileChange[] = [];
    for (const [path, before] of original) {
      const after = ws.readText(path);
      if (before === after) continue;
      const { added, removed } = lineStats(before ?? "", after ?? "");
      out.push({ path, created: before === null, deleted: after === null, added, removed });
    }
    return out;
  };
  /** Puts every touched file back as it was before the run. */
  const revert = async () => {
    for (const [path, before] of original) {
      if (ws.readText(path) === before) continue;
      if (before === null) await ws.remove(path); else await ws.writeText(path, before);
    }
    original.clear();
  };
  return { ws: wrapped, changes, revert };
}
export type TrackedWorkspace = ReturnType<typeof trackWorkspace>;
