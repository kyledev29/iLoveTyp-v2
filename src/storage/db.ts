import { deleteStored } from "../ai/chatDb";
import { idbStorage } from "../timeline/idb";
import { useCallback, useEffect, useState } from "react";
import { copyProject, createProjectFiles, removeProjectFiles } from "../project/fs";

export interface Project {
  id: string;
  name: string;
  folderId: string | null;
  createdAt: number;
  updatedAt: number;
}
export interface Folder {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

type StoreName = "projects" | "folders";
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("ilovetyp", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("projects", { keyPath: "id" });
      req.result.createObjectStore("folders", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const listProjects = () => run<Project[]>("projects", "readonly", (s) => s.getAll());
export const listFolders = () => run<Folder[]>("folders", "readonly", (s) => s.getAll());
export const getProject = (id: string) => run<Project | undefined>("projects", "readonly", (s) => s.get(id));
const putProject = (p: Project) => run("projects", "readwrite", (s) => s.put(p));
const putFolder = (f: Folder) => run("folders", "readwrite", (s) => s.put(f));

export async function createProject(name: string, folderId: string | null, withFiles = true): Promise<Project> {
  const now = Date.now();
  const p: Project = { id: crypto.randomUUID(), name, folderId, createdAt: now, updatedAt: now };
  if (withFiles) await createProjectFiles(p.id);
  await putProject(p);
  return p;
}
export async function touchProject(id: string) {
  const p = await getProject(id);
  if (p) await putProject({ ...p, updatedAt: Date.now() });
}
export async function renameProject(p: Project, name: string) {
  await putProject({ ...p, name, updatedAt: Date.now() });
}
export async function duplicateProject(p: Project, copyName: string) {
  const copy = await createProject(copyName, p.folderId, false);
  await copyProject(p.id, copy.id);
  return copy;
}
export async function deleteProject(id: string) {
  await run("projects", "readwrite", (s) => s.delete(id));
  await removeProjectFiles(id);
  void deleteStored(id); // its AI chat goes with it
  void idbStorage.deleteProject(id).catch(() => {}); // and its history
}

export async function createFolder(name: string): Promise<Folder> {
  const now = Date.now();
  const f: Folder = { id: crypto.randomUUID(), name, createdAt: now, updatedAt: now };
  await putFolder(f);
  return f;
}

/** Loads all projects and folders and exposes a refresh function. */
export function useLibrary() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [p, f] = await Promise.all([listProjects(), listFolders()]);
      setProjects(p);
      setFolders(f);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  return { projects, folders, loading, error, refresh };
}
