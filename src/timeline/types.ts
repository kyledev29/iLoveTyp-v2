import type { FileData } from "../compiler/protocol";
export type { FileData };

/**
 * Why a snapshot was taken. A snapshot is taken where work changes hands or is interrupted, never on a timer:
 * init = the project's first state; session = changes found when the project was opened again;
 * user = your edits, just before the AI starts; ai = what the AI did; leave = you left or hid the project;
 * restore = your edits, just before you went back to an older state; delete = just before something was deleted.
 */
export type SnapshotKind = "init" | "session" | "user" | "ai" | "leave" | "restore" | "delete";
export type Author = "user" | "ai" | "system";

export interface SnapNode {
  id: string;
  projectId: string;
  /** The state this one grew from. Two nodes with the same parent are two branches. */
  parentId: string | null;
  at: number;
  kind: SnapshotKind;
  author: Author;
  /** One short line written by the AI about what it did (empty otherwise). */
  summary: string;
  /** Extra detail: how an AI run ended ("aborted", "limit", "error"), or the path for "delete". */
  detail: string;
  /** Every file of the project: path -> SHA-256 of its content. A snapshot is complete by itself. */
  manifest: Record<string, string>;
  /** hash -> size in bytes, for the storage limit. */
  sizes: Record<string, number>;
  /** What changed since the parent: files touched and lines added / removed. */
  stats: { files: number; added: number; removed: number };
  pinned: boolean;
  /** A name the user gave it (pinned or not). */
  name: string;
}

export interface Limits { maxNodes: number; maxBytes: number }

/** What the timeline needs from the editor. */
export interface TimelineHost {
  /** Every file of the project as it is right now. */
  readAll(): Map<string, FileData>;
  /** Makes the project match a snapshot: writes these files and deletes these paths. */
  apply(change: { write: Map<string, FileData>; remove: string[] }): Promise<void>;
}

export interface TimelineState {
  loaded: boolean;
  nodes: SnapNode[];
  /** The snapshot the project is "at". */
  headId: string | null;
  /** There are edits that are not in any snapshot yet. */
  dirty: boolean;
  busy: boolean;
}
