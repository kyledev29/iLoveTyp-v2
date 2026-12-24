import { lineStats } from "../ai/tracked";
import { diffManifests, sameManifest, type Manifest } from "./diff";
import { byteLength, hashData } from "./hash";
import { applyPrune, planPrune } from "./prune";
import type { TimelineStorage } from "./storage";
import type { Author, FileData, Limits, SnapNode, SnapshotKind, TimelineHost, TimelineState } from "./types";

export interface SnapshotOptions { kind: SnapshotKind; author: Author; summary?: string; detail?: string }

const countLines = (t: string) => (t === "" ? 0 : t.split("\n").length - (t.endsWith("\n") ? 1 : 0));

/**
 * The history of one project: a tree of complete snapshots and a marker (HEAD) for where the project is now.
 * Going back to a snapshot only moves the marker; the next snapshot grows from it, which starts a new branch
 * when that snapshot already has a child. Operations run one after another, so a snapshot taken when the user
 * leaves cannot interleave with one taken when the AI finishes.
 */
export class Timeline {
  private nodes: SnapNode[] = [];
  private headId: string | null = null;
  private dirty = false;
  private busy = false;
  private loaded = false;
  private state: TimelineState = { loaded: false, nodes: [], headId: null, dirty: false, busy: false };
  private listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private hashes = new Map<string, { ref: FileData; hash: string }>();

  constructor(
    private projectId: string,
    private storage: TimelineStorage,
    private host: TimelineHost,
    private limits: () => Limits,
    private clock: { now: () => number; id: () => string } = { now: () => Date.now(), id: () => crypto.randomUUID() },
  ) {}

  getState = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private emit() {
    this.state = { loaded: this.loaded, nodes: this.nodes, headId: this.headId, dirty: this.dirty, busy: this.busy };
    this.listeners.forEach((f) => f());
  }
  private pending = 0;
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    this.pending++; this.busy = true; this.emit();
    const run = this.queue.then(fn, fn);
    const settle = () => { if (--this.pending === 0) { this.busy = false; this.emit(); } };
    run.then(settle, settle);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  /** The editor changed something that is not in a snapshot yet. */
  markDirty() { if (!this.dirty) { this.dirty = true; this.emit(); } }

  /** Reads the saved history, then records what changed since it was last seen (or the first state of a new project). */
  load(): Promise<void> {
    return this.enqueue(async () => {
      this.nodes = (await this.storage.nodes(this.projectId)).sort((a, b) => a.at - b.at);
      const head = await this.storage.head(this.projectId);
      this.headId = this.nodes.some((n) => n.id === head) ? head : this.nodes.at(-1)?.id ?? null;
      this.loaded = true;
      this.emit();
      await this.snapshotNow(this.nodes.length === 0 ? { kind: "init", author: "system" } : { kind: "session", author: "user" });
    });
  }

  /** Records the project as it is now, unless it equals the current snapshot. Resolves to the new snapshot or null. */
  snapshot(opts: SnapshotOptions): Promise<SnapNode | null> { return this.enqueue(() => this.snapshotNow(opts)); }

  private async hash(path: string, data: FileData): Promise<string> {
    const c = this.hashes.get(path);
    if (c && c.ref === data) return c.hash; // same text, or the very same bytes: nothing to read again
    const hash = await hashData(data);
    this.hashes.set(path, { ref: data, hash });
    return hash;
  }
  private node = (id: string | null) => (id ? this.nodes.find((n) => n.id === id) : undefined);

  private async snapshotNow(opts: SnapshotOptions, protect?: string): Promise<SnapNode | null> {
    const files = this.host.readAll();
    const manifest: Manifest = {}, sizes: Record<string, number> = {}, fresh = new Map<string, FileData>();
    for (const [path, data] of files) {
      const h = await this.hash(path, data);
      manifest[path] = h;
      if (!(h in sizes)) { sizes[h] = byteLength(data); fresh.set(h, data); }
    }
    const head = this.node(this.headId);
    if (head && sameManifest(head.manifest, manifest)) { if (this.dirty) { this.dirty = false; this.emit(); } return null; }

    const d = diffManifests(head?.manifest ?? null, manifest);
    let added = 0, removed = 0;
    for (const p of d.added) { const t = files.get(p); if (typeof t === "string") added += countLines(t); }
    for (const p of d.modified) {
      const before = await this.storage.getBlob(this.projectId, head!.manifest[p]), after = files.get(p);
      if (typeof before === "string" && typeof after === "string") { const s = lineStats(before, after); added += s.added; removed += s.removed; }
    }
    for (const p of d.deleted) { const before = await this.storage.getBlob(this.projectId, head!.manifest[p]); if (typeof before === "string") removed += countLines(before); }

    for (const [h, data] of fresh) if (!(await this.storage.hasBlob(this.projectId, h))) await this.storage.putBlob(this.projectId, h, data);
    const node: SnapNode = {
      id: this.clock.id(), projectId: this.projectId, parentId: head?.id ?? null, at: this.clock.now(),
      kind: opts.kind, author: opts.author, summary: (opts.summary ?? "").trim().slice(0, 300), detail: opts.detail ?? "",
      manifest, sizes, stats: { files: d.added.length + d.modified.length + d.deleted.length, added, removed }, pinned: false, name: "",
    };
    await this.storage.putNode(node);
    await this.storage.setHead(this.projectId, node.id);
    this.nodes = [...this.nodes, node];
    this.headId = node.id;
    this.dirty = false;
    this.emit();
    await this.pruneNow(protect ? [protect] : []);
    return node;
  }

  /** Deletes the oldest snapshots (and the contents only they used) while the project is over its limits. */
  private async pruneNow(keep: string[] = []) {
    const ids = planPrune(this.nodes, this.headId, this.limits(), keep);
    if (!ids.length) return;
    const { survivors, changed } = applyPrune(this.nodes, ids);
    await this.storage.deleteNodes(this.projectId, ids);
    for (const c of changed) await this.storage.putNode(c);
    this.nodes = survivors;
    this.emit();
    const used = new Set(survivors.flatMap((n) => Object.values(n.manifest)));
    const drop = (await this.storage.listBlobHashes(this.projectId)).filter((h) => !used.has(h));
    if (drop.length) await this.storage.deleteBlobs(this.projectId, drop);
  }

  /** Makes the project match an older snapshot and moves the marker there. Edits not in a snapshot yet are saved first. */
  restore(id: string): Promise<void> {
    return this.enqueue(async () => {
      const target = this.node(id);
      if (!target) throw new Error("This snapshot no longer exists.");
      if (id === this.headId) return;
      await this.snapshotNow({ kind: "restore", author: "user" }, id);
      const now: Manifest = {};
      for (const [path, data] of this.host.readAll()) now[path] = await this.hash(path, data);
      const d = diffManifests(now, target.manifest);
      const write = new Map<string, FileData>();
      for (const p of [...d.added, ...d.modified]) {
        const blob = await this.storage.getBlob(this.projectId, target.manifest[p]);
        if (blob === undefined) throw new Error(`The saved copy of ${p} is missing.`);
        write.set(p, blob);
      }
      await this.host.apply({ write, remove: d.deleted });
      await this.storage.setHead(this.projectId, id);
      this.headId = id;
      this.dirty = false;
      this.emit();
    });
  }

  private update(id: string, patch: Partial<SnapNode>) {
    return this.enqueue(async () => {
      const n = this.node(id);
      if (!n) return;
      const next = { ...n, ...patch };
      await this.storage.putNode(next);
      this.nodes = this.nodes.map((x) => (x.id === id ? next : x));
      this.emit();
    });
  }
  setPinned(id: string, pinned: boolean) { return this.update(id, { pinned }); }
  rename(id: string, name: string) { return this.update(id, { name: name.trim().slice(0, 80) }); }

  /** One file of a snapshot (for the AI's read-only view of the history). */
  async readFile(id: string, path: string): Promise<FileData | undefined> {
    const hash = this.node(id)?.manifest[path];
    return hash ? this.storage.getBlob(this.projectId, hash) : undefined;
  }

  /** Forgets this project's history (the project was deleted). */
  destroy() { return this.enqueue(() => this.storage.deleteProject(this.projectId)); }
}
