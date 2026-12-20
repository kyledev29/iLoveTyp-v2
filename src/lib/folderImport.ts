/**
 * Folders coming from outside: a folder picked with `<input webkitdirectory>` or dropped from the file manager.
 * Both are reduced to the same thing, `Picked`: the files with their path inside the folder, and the folders themselves
 * (so empty ones survive a drop). `planImport` then decides where everything goes in the project.
 */
export interface PickedFile { file: File; path: string }     // path relative to the drop target: "Report/figures/a.png"
export interface Picked { files: PickedFile[]; dirs: string[]; tooMany: boolean }

export const MAX_FILES = 3000;
export const MAX_BYTES = 300 * 1024 * 1024;

/** Files the operating system adds on its own: never part of what the person meant to upload. */
const JUNK = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|__MACOSX|\._[^/]+)(\/|$)/;

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** Does the drop contain a folder? Must be called while the drop event is being handled. */
export function hasDirectory(dt: DataTransfer): boolean {
  return Array.from(dt.items ?? []).some((i) => i.kind === "file" && !!i.webkitGetAsEntry?.()?.isDirectory);
}

function parentDirs(paths: string[]): string[] {
  const dirs = new Set<string>();
  for (const p of paths) for (let i = p.indexOf("/"); i >= 0; i = p.indexOf("/", i + 1)) dirs.add(p.slice(0, i));
  return [...dirs].sort();
}

/** The result of `<input type=file webkitdirectory>` (or of a plain multi-file input): paths come from webkitRelativePath. */
export function pickedFromInput(list: File[]): Picked {
  const files: PickedFile[] = [];
  let bytes = 0;
  for (const file of list) {
    const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    if (JUNK.test(path)) continue;
    bytes += file.size;
    files.push({ file, path });
  }
  const tooMany = files.length > MAX_FILES || bytes > MAX_BYTES;
  return { files: tooMany ? [] : files, dirs: tooMany ? [] : parentDirs(files.map((f) => f.path)), tooMany };
}

const entryFile = (e: FileSystemFileEntry) => new Promise<File>((res, rej) => e.file(res, rej));
const readBatch = (r: FileSystemDirectoryReader) => new Promise<FileSystemEntry[]>((res, rej) => r.readEntries(res, rej));

/**
 * Reads everything in a drop: files, folders (walked recursively, empty ones included) or both. Call it directly from the
 * drop handler, before anything is awaited: the browser only lets the event's items be read while it is being handled.
 */
export function readDrop(dt: DataTransfer): Promise<Picked> {
  const items = Array.from(dt.items ?? []).filter((i) => i.kind === "file").map((i) => ({ entry: i.webkitGetAsEntry?.() ?? null, file: i.getAsFile() }));
  const loose = Array.from(dt.files ?? []);
  if (!items.length || items.every((i) => !i.entry)) return Promise.resolve(pickedFromInput(loose)); // no entry API: plain files

  const picked: Picked = { files: [], dirs: [], tooMany: false };
  let bytes = 0;
  const full = () => picked.tooMany || (picked.tooMany = picked.files.length > MAX_FILES || bytes > MAX_BYTES);

  const add = (file: File, path: string) => {
    if (JUNK.test(path)) return;
    bytes += file.size;
    picked.files.push({ file, path });
  };
  async function walk(dir: FileSystemDirectoryEntry, path: string): Promise<void> {
    if (JUNK.test(path)) return;
    picked.dirs.push(path);
    const reader = dir.createReader();
    for (let batch = await readBatch(reader); batch.length && !full(); batch = await readBatch(reader)) { // readEntries returns at most ~100 at a time
      for (const e of batch) {
        if (full()) return;
        if (e.isDirectory) await walk(e as FileSystemDirectoryEntry, `${path}/${e.name}`);
        else add(await entryFile(e as FileSystemFileEntry), `${path}/${e.name}`);
      }
    }
  }

  return (async () => {
    for (const { entry, file } of items) {
      if (full()) break;
      try {
        if (entry?.isDirectory) await walk(entry as FileSystemDirectoryEntry, entry.name);
        else if (entry?.isFile) add(await entryFile(entry as FileSystemFileEntry), entry.name);
        else if (file) add(file, file.name);
      } catch { /* unreadable entry: skipped */ }
    }
    if (picked.tooMany) return { files: [], dirs: [], tooMany: true };
    picked.dirs = [...new Set([...picked.dirs, ...parentDirs(picked.files.map((f) => f.path))])].sort();
    return picked;
  })();
}

export interface ImportPlan {
  dirs: string[];                                   // folders to create, as project paths
  files: { file: File; dest: string }[];            // files to write
  folders: string[];                                // the top-level folders as they end up named
}

/**
 * Where a pick goes in the project under `dir`. A folder is never merged into or written over one that already exists:
 * it takes the next free name instead ("Report (2)"). Loose files keep their names, as uploads always have.
 * @param used every file and folder path that exists now
 */
export function planImport(picked: Picked, dir: string, used: Set<string>): ImportPlan {
  const tops = new Set(picked.dirs.filter((d) => !d.includes("/")));
  const rename = new Map<string, string>();
  for (const top of tops) {
    let name = top, n = 1;
    while (used.has(join(dir, name))) name = `${top} (${++n})`;
    used.add(join(dir, name));
    rename.set(top, name);
  }
  const dest = (p: string) => {
    const i = p.indexOf("/");
    const top = i < 0 ? p : p.slice(0, i);
    const to = i >= 0 || tops.has(p) ? rename.get(top) : undefined;
    return join(dir, to === undefined ? p : i < 0 ? to : to + p.slice(i));
  };
  return { dirs: picked.dirs.map(dest), files: picked.files.map((f) => ({ file: f.file, dest: dest(f.path) })), folders: [...rename.values()] };
}
