import { createZip, type ZipEntry } from "../lib/zip";
import { safeFileName, uniqueName } from "../lib/download";
import type { Folder, Project } from "../storage/db";
import { listTree, readFile } from "./fs";

/** Every file of a project (and its empty folders) as ZIP entries, with paths relative to the project root. */
async function projectEntries(id: string, prefix = ""): Promise<ZipEntry[]> {
  const tree = await listTree(id);
  const entries: ZipEntry[] = [];
  const hasFiles = (dir: string) => tree.files.some((f) => f.path.startsWith(`${dir}/`));
  for (const d of tree.dirs) if (!hasFiles(d)) entries.push({ path: `${prefix}${d}/` });
  for (const f of tree.files) entries.push({ path: prefix + f.path, data: await readFile(id, f.path) });
  return entries;
}

/** The whole project source as one ZIP file. */
export async function projectZip(id: string): Promise<Blob> {
  return createZip(await projectEntries(id));
}

/**
 * Backup of everything: the dashboard's structure (folders, then one ZIP per project).
 * Names that collide inside the same folder get a number, e.g. "Report (2).zip".
 */
export async function backupZip(projects: Project[], folders: Folder[], onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const entries: ZipEntry[] = [];
  const folderDir = new Map<string, string>();
  const usedFolders = new Set<string>();
  for (const f of [...folders].sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = uniqueName(safeFileName(f.name, "folder"), usedFolders);
    folderDir.set(f.id, dir);
    entries.push({ path: `${dir}/` }); // keeps empty folders
  }

  const usedNames = new Map<string, Set<string>>(); // directory -> names taken
  const ordered = [...projects].sort((a, b) => a.name.localeCompare(b.name));
  let done = 0;
  for (const p of ordered) {
    const dir = (p.folderId && folderDir.get(p.folderId)) || "";
    const taken = usedNames.get(dir) ?? new Set<string>();
    usedNames.set(dir, taken);
    const file = uniqueName(safeFileName(p.name), taken, ".zip");
    const zip = new Uint8Array(await (await projectZip(p.id)).arrayBuffer());
    entries.push({ path: dir ? `${dir}/${file}` : file, data: zip, store: true, modified: new Date(p.updatedAt) });
    onProgress?.(++done, ordered.length);
  }
  return createZip(entries);
}
