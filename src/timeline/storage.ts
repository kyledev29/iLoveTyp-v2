import type { FileData, SnapNode } from "./types";

/** Where snapshots live. The browser uses IndexedDB (idb.ts); tests use memory. */
export interface TimelineStorage {
  nodes(projectId: string): Promise<SnapNode[]>;
  putNode(node: SnapNode): Promise<void>;
  deleteNodes(projectId: string, ids: string[]): Promise<void>;
  head(projectId: string): Promise<string | null>;
  setHead(projectId: string, id: string | null): Promise<void>;
  hasBlob(projectId: string, hash: string): Promise<boolean>;
  putBlob(projectId: string, hash: string, data: FileData): Promise<void>;
  getBlob(projectId: string, hash: string): Promise<FileData | undefined>;
  listBlobHashes(projectId: string): Promise<string[]>;
  deleteBlobs(projectId: string, hashes: string[]): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
}

export class MemoryStorage implements TimelineStorage {
  private n = new Map<string, Map<string, SnapNode>>();
  private h = new Map<string, string | null>();
  private b = new Map<string, Map<string, FileData>>();
  private nodeMap = (p: string) => this.n.get(p) ?? this.n.set(p, new Map()).get(p)!;
  private blobMap = (p: string) => this.b.get(p) ?? this.b.set(p, new Map()).get(p)!;
  async nodes(p: string) { return [...this.nodeMap(p).values()].map((x) => structuredClone(x)); }
  async putNode(node: SnapNode) { this.nodeMap(node.projectId).set(node.id, structuredClone(node)); }
  async deleteNodes(p: string, ids: string[]) { for (const id of ids) this.nodeMap(p).delete(id); }
  async head(p: string) { return this.h.get(p) ?? null; }
  async setHead(p: string, id: string | null) { this.h.set(p, id); }
  async hasBlob(p: string, hash: string) { return this.blobMap(p).has(hash); }
  async putBlob(p: string, hash: string, data: FileData) { this.blobMap(p).set(hash, typeof data === "string" ? data : data.slice()); }
  async getBlob(p: string, hash: string) { return this.blobMap(p).get(hash); }
  async listBlobHashes(p: string) { return [...this.blobMap(p).keys()]; }
  async deleteBlobs(p: string, hashes: string[]) { for (const x of hashes) this.blobMap(p).delete(x); }
  async deleteProject(p: string) { this.n.delete(p); this.h.delete(p); this.b.delete(p); }
}
