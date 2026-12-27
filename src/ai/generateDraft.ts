/**
 * What is typed and attached on the Generate page, until a project is made from it. It lives outside the page, so
 * leaving the page (even while a file is still being read) loses nothing, and it is stored, so a reload does not either.
 */
import { useSyncExternalStore } from "react";
import { AttachmentError, prepareAttachment, type AttachErrorCode, type Caps, type Prepared } from "./attachments";
import { deleteStored, getRecord, putRecord } from "./chatDb";
import type { GenerateJob } from "./generateJob";

export const MAX_FILES = 5;
export interface DraftFile { id: string; name: string; prepared?: Prepared; error?: { code: AttachErrorCode; detail: string } }
export interface GenerateDraft { loaded: boolean; text: string; mode: GenerateJob["mode"]; files: DraftFile[]; folderId: string | null }

const KEY = "draft:generate";
const EMPTY: GenerateDraft = { loaded: false, text: "", mode: "plan", files: [], folderId: null };
let state = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

let timer: ReturnType<typeof setTimeout> | undefined;
function flush() {
  if (timer === undefined) return;
  clearTimeout(timer);
  timer = undefined;
  const { text, mode, folderId } = state;
  const files = state.files.filter((f) => f.prepared); // a file still being read is saved when it is ready
  const write = !text && !files.length ? deleteStored(KEY) : putRecord({ projectId: KEY, text, mode, folderId, files } as { projectId: string });
  void write.catch(() => undefined); // storage unavailable: the draft still lives as long as the tab
}
if (typeof addEventListener !== "undefined") addEventListener("pagehide", flush);

export function setDraft(patch: Partial<GenerateDraft> | ((d: GenerateDraft) => Partial<GenerateDraft>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  emit();
  clearTimeout(timer);
  timer = setTimeout(flush, 250);
}

let loading: Promise<void> | null = null;
export const loadDraft = () => (loading ??= (async () => {
  const stored = await getRecord<Partial<GenerateDraft>>(KEY);
  state = { ...EMPTY, ...(stored ? { text: stored.text ?? "", mode: stored.mode ?? "plan", files: stored.files ?? [], folderId: stored.folderId ?? null } : {}), loaded: true };
  emit();
})());

export function useGenerateDraft(): GenerateDraft {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
}

export async function addDraftFiles(files: File[], caps: Caps) {
  const take = files.slice(0, Math.max(0, MAX_FILES - state.files.length)).map((file) => ({ id: crypto.randomUUID(), file }));
  setDraft((d) => ({ files: [...d.files, ...take.map(({ id, file }) => ({ id, name: file.name }))] }));
  for (const { id, file } of take) {
    let patch: Partial<DraftFile>;
    try { patch = { prepared: await prepareAttachment({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type }, caps) }; }
    catch (e) { patch = { error: e instanceof AttachmentError ? { code: e.code, detail: e.detail } : { code: "unreadable", detail: "" } }; }
    setDraft((d) => ({ files: d.files.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  }
}

export function clearDraft() {
  setDraft((d) => ({ text: "", files: [], folderId: null, mode: d.mode }));
  flush();
}
