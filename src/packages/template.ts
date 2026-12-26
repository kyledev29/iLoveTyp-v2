import { createProject, deleteProject } from "../storage/db";
import { pinStorageKey, writeFile, DEFAULT_MAIN_FILE } from "../project/fs";
import type { TemplateInfo } from "./catalog";
import { GITHUB_API_URL, RAW_URL } from "./config";
import { downloadTarball } from "./download";
import { getPackage, type PkgSpec } from "./store";
import { gunzip, untar } from "./tar";

interface TFile { path: string; data: Uint8Array }
export type TemplateProgress = (done: number, total: number) => void;

const norm = (p: string) => p.replace(/^(\.?\/)+/, "").replace(/\/+$/, "");
const join = (...parts: string[]) => parts.filter(Boolean).join("/");
const encode = (p: string) => p.split("/").map(encodeURIComponent).join("/");
const safe = (p: string) => !!p && !p.startsWith("/") && !p.split("/").some((s) => s === ".." || s === "");

async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

/** Lists the template folder with the GitHub API (one request), then downloads every file from raw.githubusercontent.com. */
async function fromGitHub(spec: PkgSpec, tpl: TemplateInfo, onProgress?: TemplateProgress): Promise<TFile[]> {
  const dir = join("packages/preview", spec.name, spec.version, tpl.path);
  let res: Response;
  try { res = await fetch(`${GITHUB_API_URL}/git/trees/main:${encode(dir)}?recursive=1`); }
  catch { throw new Error("GitHub could not be reached"); }
  if (res.status === 404) throw new Error("The template folder was not found in the registry");
  if (res.status === 403 || res.status === 429) throw new Error("GitHub rate limit reached, try again later");
  if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
  const listing = await res.json() as { tree?: { path: string; type: string; mode?: string }[]; truncated?: boolean };
  if (listing.truncated) throw new Error("The template has too many files to list");
  const blobs = (listing.tree ?? []).filter((n) => n.type === "blob" && n.mode !== "120000" && safe(n.path));
  if (!blobs.length) throw new Error("The template folder is empty");

  let done = 0;
  onProgress?.(0, blobs.length);
  return pool(blobs, 6, async (n) => {
    const r = await fetch(`${RAW_URL}/${spec.name}/${spec.version}/${encode(join(tpl.path, n.path))}`);
    if (!r.ok) throw new Error(`Could not download ${n.path} (HTTP ${r.status})`);
    const data = new Uint8Array(await r.arrayBuffer());
    onProgress?.(++done, blobs.length);
    return { path: n.path, data };
  });
}

/** Fallback: the template folder of the package archive, from this device or from the registry. */
async function fromArchive(spec: PkgSpec, tpl: TemplateInfo, onProgress?: TemplateProgress): Promise<TFile[]> {
  const tar = (await getPackage(spec))?.data ?? await downloadTarball(spec);
  const prefix = tpl.path ? `${tpl.path}/` : "";
  const files = [...untar(await gunzip(tar))]
    .map((f) => ({ path: norm(f.path), data: f.data }))
    .filter((f) => f.path.startsWith(prefix) && safe(f.path.slice(prefix.length)))
    .map((f) => ({ path: f.path.slice(prefix.length), data: f.data.slice() }));
  if (!files.length) throw new Error("The template folder is empty");
  onProgress?.(files.length, files.length);
  return files;
}

/** The files of a template, checked to contain its entry file. */
export async function templateFiles(spec: PkgSpec, tpl: TemplateInfo, onProgress?: TemplateProgress): Promise<TFile[]> {
  let files: TFile[];
  // A template that was installed lives on this device: use it first, so creating a project works offline and is instant.
  const local = await getPackage(spec).catch(() => undefined);
  if (local) {
    try { files = await fromArchive(spec, tpl, onProgress); }
    catch { files = await fromGitHub(spec, tpl, onProgress); }
  } else {
    try {
      files = await fromGitHub(spec, tpl, onProgress);
    } catch (github) {
      try { files = await fromArchive(spec, tpl, onProgress); }
      catch { throw github; } // the first error is the one worth showing
    }
  }
  if (!files.some((f) => f.path === tpl.entrypoint)) throw new Error(`The entry file ${tpl.entrypoint} is missing from the template`);
  return files;
}

/**
 * Creates a project from a template package, like `typst init`: the files of the template folder become the
 * project's files and the project starts at the template's entrypoint. Returns the new project's id.
 */
export async function createProjectFromTemplate(spec: PkgSpec, tpl: TemplateInfo, projectName: string, onProgress?: TemplateProgress): Promise<string> {
  const files = await templateFiles(spec, tpl, onProgress);

  const project = await createProject(projectName, null, false);
  try {
    for (const f of files) await writeFile(project.id, f.path, f.data);
    // The editor opens (and previews) the pinned file first; main.typ needs no pin.
    if (tpl.entrypoint !== DEFAULT_MAIN_FILE) localStorage.setItem(pinStorageKey(project.id), tpl.entrypoint);
  } catch (e) {
    await deleteProject(project.id).catch(() => undefined);
    throw e;
  }
  return project.id;
}
