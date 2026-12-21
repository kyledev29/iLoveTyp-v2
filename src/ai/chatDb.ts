import type { Turn } from "./chatStore";

/** One record per project in its own small database, so the project database and its migrations stay untouched. */
export interface StoredChat { projectId: string; turns: Turn[]; history: unknown[]; updatedAt: number }

const NAME = "ilovetyp-ai", STORE = "chats";
let opened: Promise<IDBDatabase> | null = null;
const open = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open(NAME, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "projectId" });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { opened = null; reject(r.error); };
}));

async function request<T>(mode: IDBTransactionMode, make: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const r = make(db.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Storage can be unavailable (private mode, quota): the chat then simply is not remembered. */
export const readStored = async (projectId: string): Promise<StoredChat | null> => { try { return (await request("readonly", (s) => s.get(projectId))) ?? null; } catch { return null; } };
export const writeStored = async (c: StoredChat): Promise<void> => { try { await request("readwrite", (s) => s.put(c)); } catch { /* not remembered */ } };
export const deleteStored = async (projectId: string): Promise<void> => { try { await request("readwrite", (s) => s.delete(projectId)); } catch { /* nothing to delete */ } };
