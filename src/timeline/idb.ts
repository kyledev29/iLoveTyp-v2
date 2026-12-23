import type { TimelineStorage } from "./storage";
import type { FileData, SnapNode } from "./types";

/**
 * IndexedDB storage of snapshots: its own database, so the project database and its migrations stay untouched.
 * Blobs are keyed by [project, hash], so identical content is stored once per project however many snapshots use it.
 */
const NAME = "ilovetyp-timeline";
let opened: Promise<IDBDatabase> | null = null;
const open = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => {
    const db = r.result;
    db.createObjectStore("nodes", { keyPath: "id" }).createIndex("project", "projectId");
    db.createObjectStore("heads", { keyPath: "projectId" });
    db.createObjectStore("blobs", { keyPath: ["projectId", "hash"] }).createIndex("project", "projectId");
  };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { opened = null; reject(r.error); };
}));

const wrap = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });

export const idbStorage: TimelineStorage = {
  async nodes(projectId) { const db = await open(); return wrap<SnapNode[]>(db.transaction("nodes").objectStore("nodes").index("project").getAll(projectId)); },
  async putNode(node) { const db = await open(); const tx = db.transaction("nodes", "readwrite"); tx.objectStore("nodes").put(node); await done(tx); },
  async deleteNodes(_p, ids) { const db = await open(); const tx = db.transaction("nodes", "readwrite"); for (const id of ids) tx.objectStore("nodes").delete(id); await done(tx); },
  async head(projectId) { const db = await open(); return (await wrap<{ id: string | null } | undefined>(db.transaction("heads").objectStore("heads").get(projectId)))?.id ?? null; },
  async setHead(projectId, id) { const db = await open(); const tx = db.transaction("heads", "readwrite"); tx.objectStore("heads").put({ projectId, id }); await done(tx); },
  async hasBlob(projectId, hash) { const db = await open(); return (await wrap(db.transaction("blobs").objectStore("blobs").count([projectId, hash]))) > 0; },
  async putBlob(projectId, hash, data: FileData) { const db = await open(); const tx = db.transaction("blobs", "readwrite"); tx.objectStore("blobs").put({ projectId, hash, data }); await done(tx); },
  async getBlob(projectId, hash) { const db = await open(); return (await wrap<{ data: FileData } | undefined>(db.transaction("blobs").objectStore("blobs").get([projectId, hash])))?.data; },
  async listBlobHashes(projectId) { const db = await open(); return (await wrap<{ hash: string }[]>(db.transaction("blobs").objectStore("blobs").index("project").getAll(projectId))).map((b) => b.hash); },
  async deleteBlobs(projectId, hashes) { const db = await open(); const tx = db.transaction("blobs", "readwrite"); for (const h of hashes) tx.objectStore("blobs").delete([projectId, h]); await done(tx); },
  async deleteProject(projectId) {
    const db = await open();
    const nodes = await wrap<SnapNode[]>(db.transaction("nodes").objectStore("nodes").index("project").getAll(projectId));
    const hashes = await wrap<{ hash: string }[]>(db.transaction("blobs").objectStore("blobs").index("project").getAll(projectId));
    const tx = db.transaction(["nodes", "heads", "blobs"], "readwrite");
    for (const n of nodes) tx.objectStore("nodes").delete(n.id);
    tx.objectStore("heads").delete(projectId);
    for (const b of hashes) tx.objectStore("blobs").delete([projectId, b.hash]);
    await done(tx);
  },
};
