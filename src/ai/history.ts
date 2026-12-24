import { diffManifests } from "../timeline/diff";
import type { FileData, SnapNode } from "../timeline/types";

/**
 * What the AI sees as its file system. Only the AI sees it: it is not part of the project and not in the file tree.
 *
 *   /workspace              the project the user is editing (read and write). Plain relative paths mean the same place.
 *   /workspace-<id>         a complete read-only copy of the project at one snapshot of its history
 *   /timeline.json          the map of the history: which snapshot is which, how they relate (a tree), what each one changed
 *
 * The ids mean nothing by themselves, so a snapshot can only be opened after /timeline.json has been read.
 */
export const MAIN = "/workspace";
export const INDEX = "/timeline.json";

export interface HistoryEntry {
  ref: string;
  at: number;
  kind: string;
  author: string;
  summary: string;
  name: string;
  detail: string;
  parentRef: string | null;
  head: boolean;
  stats: { files: number; added: number; removed: number };
}
export interface HistoryMount {
  /** Newest first. */
  entries(): HistoryEntry[];
  /** The files of a snapshot (null for an unknown id). */
  files(ref: string): { path: string; size: number }[] | null;
  /** One file of a snapshot (null when the snapshot or the file does not exist). */
  read(ref: string, path: string): Promise<FileData | null>;
  /** The text of /timeline.json. */
  index(): string;
}
export interface HistorySource {
  nodes(): SnapNode[];
  headId(): string | null;
  /** The project has edits that are not in any snapshot yet. */
  dirty(): boolean;
  read(id: string, path: string): Promise<FileData | undefined>;
}

/** Where a path the AI wrote points. `main` paths are relative to the project ("" is its root). */
export type VPath =
  | { kind: "main"; path: string }
  | { kind: "root" }
  | { kind: "index" }
  | { kind: "snapshot"; ref: string; rest: string };

const clean = (p: string): string | null => {
  const v = p.replace(/^\/+/, "").replace(/\/+$/, "");
  if (v === "") return "";
  return v.includes("\\") || v.split("/").some((s) => s === ".." || s === "" || s === ".") ? null : v;
};

/**
 * Reads a path as the AI wrote it. A path that starts with `/workspace-<id>` or is `/timeline.json` is outside the project;
 * `/workspace/...` and plain relative paths are the project; any other path starting with `/` is read as relative to the project
 * (Typst writes `/image.png` for the project root, and models copy that habit).
 */
export function parseVPath(raw: string): VPath | { error: string } {
  const t = raw.trim();
  if (t === "/" ) return { kind: "root" };
  if (t === INDEX) return { kind: "index" };
  const snap = /^\/workspace-([A-Za-z0-9]+)(?:\/(.*))?$/.exec(t);
  if (snap) {
    const rest = clean(snap[2] ?? "");
    return rest === null ? { error: `invalid path "${raw}".` } : { kind: "snapshot", ref: snap[1], rest };
  }
  const main = /^\/workspace(?:\/(.*))?$/.exec(t);
  const rel = clean(main ? main[1] ?? "" : t);
  return rel === null ? { error: `invalid path "${raw}".` } : { kind: "main", path: rel };
}

export const shortRef = (id: string) => id.replace(/-/g, "").slice(0, 8);
const when = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");

const KINDS = {
  init: "the project's first state",
  session: "changes found when the project was opened again",
  user: "the user's edits, saved just before the AI started",
  ai: "what the AI did in one run",
  leave: "the user's edits, saved when they left or hid the project",
  restore: "the user's edits, saved just before they went back to an older state",
  delete: "saved just before the user deleted something (see `note`)",
};

export function createHistoryMount(src: HistorySource): HistoryMount {
  const find = (ref: string): SnapNode | undefined => {
    const nodes = src.nodes();
    if (ref.toLowerCase() === "head") return nodes.find((n) => n.id === src.headId());
    const r = ref.toLowerCase();
    const exact = nodes.find((n) => shortRef(n.id) === r);
    if (exact) return exact;
    const near = r.length >= 4 ? nodes.filter((n) => shortRef(n.id).startsWith(r)) : [];
    return near.length === 1 ? near[0] : undefined;
  };
  const entries = (): HistoryEntry[] => {
    const head = src.headId();
    return [...src.nodes()].sort((a, b) => b.at - a.at).map((n) => ({
      ref: shortRef(n.id), at: n.at, kind: n.kind, author: n.author, summary: n.summary, name: n.name, detail: n.detail,
      parentRef: n.parentId ? shortRef(n.parentId) : null, head: n.id === head, stats: n.stats,
    }));
  };
  return {
    entries,
    files: (ref) => {
      const n = find(ref);
      return n ? Object.entries(n.manifest).map(([path, hash]) => ({ path, size: n.sizes[hash] ?? 0 })).sort((a, b) => a.path.localeCompare(b.path)) : null;
    },
    read: async (ref, path) => { const n = find(ref); return n && path in n.manifest ? (await src.read(n.id, path)) ?? null : null; },
    index: () => renderIndex(src.nodes(), src.headId(), src.dirty()),
  };
}

/** The text of /timeline.json: a header, then one line per snapshot (newest first) so a long history stays readable. */
export function renderIndex(nodes: SnapNode[], headId: string | null, dirty: boolean): string {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string, string[]>();
  for (const n of nodes) if (n.parentId && byId.has(n.parentId)) (children.get(n.parentId) ?? children.set(n.parentId, []).get(n.parentId)!).push(shortRef(n.id));
  const roots = nodes.filter((n) => !n.parentId || !byId.has(n.parentId)).sort((a, b) => a.at - b.at).map((n) => shortRef(n.id));
  const rows = [...nodes].sort((a, b) => b.at - a.at).map((n) => {
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    const d = diffManifests(parent?.manifest ?? null, n.manifest);
    const changed = [...d.added, ...d.modified, ...d.deleted];
    const row: Record<string, unknown> = {
      id: shortRef(n.id), path: `/workspace-${shortRef(n.id)}`, time: when(n.at), by: n.author, kind: n.kind,
      title: n.name || n.summary || n.kind, parent: parent ? shortRef(parent.id) : null, children: children.get(n.id) ?? [],
      changes: { files: n.stats.files, added: n.stats.added, removed: n.stats.removed, paths: changed.slice(0, 6), more: Math.max(0, changed.length - 6) },
    };
    if (n.summary && n.summary !== row.title) row.summary = n.summary;
    if (n.detail) row.note = n.detail;
    if (n.pinned) row.pinned = true;
    if (n.id === headId) row.current = true;
    return `    ${JSON.stringify(row)}`;
  });
  const head = headId && byId.get(headId) ? shortRef(headId) : null;
  return [
    "{",
    `  "about": "The history of this project. Every snapshot is a complete read-only copy of the project, at /workspace-<id>. Snapshots form a tree: a snapshot grew from its parent; two snapshots with the same parent are two branches (the user went back and edited from an older state). 'current' is the snapshot /workspace was last at.",`,
    `  "layout": ${JSON.stringify({ "/workspace": "the project the user is editing now (writable)", "/workspace-<id>": "a snapshot (read-only)", "/timeline.json": "this file" })},`,
    `  "kinds": ${JSON.stringify(KINDS)},`,
    `  "current": ${JSON.stringify(head)},`,
    `  "workspaceHasEditsNotInAnySnapshot": ${dirty},`,
    `  "roots": ${JSON.stringify(roots)},`,
    `  "snapshots": [${rows.length ? "\n" + rows.join(",\n") + "\n  " : ""}]`,
    "}",
  ].join("\n");
}
