import { useRef, useState } from "react";
import { AlertTriangle, Loader2, Paperclip, Sparkles, X } from "lucide-react";
import { useI18n } from "../i18n";
import { Button } from "./ui";
import { Dialog } from "./Dialog";
import { AttachmentError, prepareAttachment, type AttachErrorCode, type Prepared } from "../ai/attachments";
import { saveGenerateJob, type GenerateJob } from "../ai/generateJob";
import { activeProfile, isConfigured, setActiveProfile, useAiSettings } from "../ai/settings";
import { createProject, deleteProject } from "../storage/db";
import { navigate } from "../router";

const MAX_FILES = 5;
interface Item { id: string; name: string; prepared?: Prepared; error?: { code: AttachErrorCode; detail: string } }

export default function GenerateDialog({ folderId, onClose, onSettings }: { folderId: string | null; onClose: () => void; onSettings: () => void }) {
  const { t } = useI18n();
  const ai = useAiSettings();
  const profile = activeProfile(ai);
  const configured = isConfigured(profile);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<GenerateJob["mode"]>("plan");
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);

  const reading = items.some((i) => !i.prepared && !i.error);
  const ready = configured && !busy && !reading && !items.some((i) => i.error) && text.trim() !== "";

  const addFiles = async (files: File[]) => {
    const take = files.slice(0, Math.max(0, MAX_FILES - items.length)).map((file) => ({ id: crypto.randomUUID(), file }));
    const caps = { images: !!profile?.acceptsImages, pdf: !!profile?.acceptsPdf };
    setItems((all) => [...all, ...take.map(({ id, file }) => ({ id, name: file.name }))]);
    for (const { id, file } of take) {
      let patch: Partial<Item>;
      try { patch = { prepared: await prepareAttachment({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type }, caps) }; }
      catch (e) { patch = { error: e instanceof AttachmentError ? { code: e.code, detail: e.detail } : { code: "unreadable", detail: "" } }; }
      setItems((all) => all.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    }
  };

  const create = async () => {
    if (!ready || !profile) return;
    const ctl = (abort.current = new AbortController());
    setBusy(true); setError("");
    let projectId: string | null = null;
    try {
      const { nameProject } = await import("../ai/projectName");
      const name = await nameProject(profile, text.trim(), ctl.signal);
      if (ctl.signal.aborted) return;
      projectId = (await createProject(name, folderId)).id;
      await saveGenerateJob(projectId, { mode, text: text.trim(), files: items.flatMap((i) => (i.prepared ? [i.prepared] : [])) });
      navigate(`/project/${projectId}`);
    } catch (e) {
      if (ctl.signal.aborted) return;
      if (projectId) await deleteProject(projectId).catch(() => undefined);
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const close = () => { abort.current?.abort(); onClose(); };

  return (
    <Dialog title={t("generate.title")} size="lg" onClose={close}
      footer={<>
        <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={!ready} onClick={() => void create()}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {busy ? t("generate.creating") : mode === "plan" ? t("generate.makePlan") : t("generate.create")}
        </Button>
      </>}>
      <div className="space-y-4" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(Array.from(e.dataTransfer.files)); }}>
        {!configured && (
          <div className="flex items-center gap-2 rounded-md border border-line bg-sunken/60 p-2.5 text-sm">
            <span className="min-w-0 flex-1">{t("ai.chat.noModel")}</span><Button onClick={onSettings}>{t("ai.openSettings")}</Button>
          </div>
        )}
        <div className="rounded-lg border border-line bg-bg">
          <textarea autoFocus rows={6} value={text} disabled={busy} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void create(); }}
            placeholder={t("generate.placeholder")} aria-label={t("generate.placeholder")}
            className="block w-full resize-y bg-transparent px-3 py-2.5 text-sm" />
          {items.length > 0 && (
            <ul className="space-y-1 px-2 pb-1">
              {items.map((i) => (
                <li key={i.id} className={`flex items-start gap-1.5 text-xs ${i.error ? "text-danger" : "text-muted"}`}>
                  {i.error ? <AlertTriangle size={12} className="mt-0.5 shrink-0" /> : i.prepared ? <Paperclip size={12} className="mt-0.5 shrink-0" /> : <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin" />}
                  <span className="min-w-0 flex-1 break-words">{i.error ? t(`ai.attach.${i.error.code}`, { name: i.name, detail: i.error.detail }) : i.name}</span>
                  <button onClick={() => setItems((all) => all.filter((x) => x.id !== i.id))} disabled={busy} aria-label={t("ai.chat.removeFile", { name: i.name })} className="rounded p-0.5 hover:bg-sunken"><X size={12} /></button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2 px-1.5 pb-1.5">
            <input ref={picker} type="file" multiple hidden onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            <button onClick={() => picker.current?.click()} disabled={busy || items.length >= MAX_FILES} aria-label={t("ai.chat.attach")} title={t("ai.chat.attach")} className="rounded p-1.5 text-muted hover:bg-sunken hover:text-fg disabled:opacity-40"><Paperclip size={16} /></button>
            {ai.profiles.length > 0 && (
              <select aria-label={t("ai.chat.model")} value={ai.activeId ?? ""} disabled={busy} onChange={(e) => setActiveProfile(e.target.value)} className="min-w-0 max-w-[14rem] truncate rounded bg-transparent px-1 py-1 text-xs text-muted hover:bg-sunken">
                {ai.profiles.map((p) => <option key={p.id} value={p.id}>{p.name || p.model}</option>)}
              </select>
            )}
          </div>
        </div>
        <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy}>
          <legend className="sr-only">{t("generate.mode")}</legend>
          {(["plan", "direct"] as const).map((m) => (
            <label key={m} className={`flex cursor-pointer gap-2 rounded-md border p-3 ${mode === m ? "border-accent" : "border-line"}`}>
              <input type="radio" name="generate-mode" checked={mode === m} onChange={() => setMode(m)} className="mt-0.5" />
              <span>
                <span className="block text-sm font-semibold">{t(`generate.${m}`)}</span>
                <span className="block text-xs text-muted">{t(`generate.${m}Hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {error && <p role="alert" className="break-words text-sm text-danger">{error.slice(0, 300)}</p>}
      </div>
    </Dialog>
  );
}
