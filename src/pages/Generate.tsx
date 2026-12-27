import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowUp, Loader2, Paperclip, Plus, X } from "lucide-react";
import { useI18n } from "../i18n";
import { APP } from "../app-info";
import { useIsMobile } from "../storage/settings";
import { createProject, deleteProject, useLibrary } from "../storage/db";
import { navigate } from "../router";
import { Badge, BrandNavigation, Button } from "../components/ui";
import { TopBar } from "../components/TopBar";
import { AppRail } from "../components/AppRail";
import { SettingsDialog } from "../components/SettingsDialog";
import type { Menu } from "../components/MenuBar";
import { addDraftFiles, clearDraft, loadDraft, MAX_FILES, setDraft, useGenerateDraft } from "../ai/generateDraft";
import { saveGenerateJob } from "../ai/generateJob";
import { activeProfile, isConfigured, setActiveProfile, useAiSettings } from "../ai/settings";

export default function Generate({ route }: { route: string }) {
  const { t } = useI18n();
  const mobile = useIsMobile();
  const ai = useAiSettings();
  const profile = activeProfile(ai);
  const configured = isConfigured(profile);
  const draft = useGenerateDraft();
  const { folders } = useLibrary();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<"ai" | "about" | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => { void loadDraft(); return () => abort.current?.abort(); }, []);
  // The dashboard says which folder was open; coming from the rail keeps what the draft had.
  const folderParam = new URLSearchParams(route.split("?")[1] ?? "").get("folder");
  useEffect(() => { if (draft.loaded && folderParam !== null) setDraft({ folderId: folderParam || null }); }, [draft.loaded, folderParam]);

  const reading = draft.files.some((f) => !f.prepared && !f.error);
  const ready = draft.loaded && configured && !busy && !reading && !draft.files.some((f) => f.error) && draft.text.trim() !== "";
  const addFiles = (files: File[]) => void addDraftFiles(files, { images: !!profile?.acceptsImages, pdf: !!profile?.acceptsPdf });

  const create = async () => {
    if (!ready || !profile) return;
    const ctl = (abort.current = new AbortController());
    const { text, mode, files, folderId } = draft;
    setBusy(true); setError("");
    let projectId: string | null = null;
    try {
      const { nameProject } = await import("../ai/projectName");
      const name = await nameProject(profile, text.trim(), ctl.signal);
      if (ctl.signal.aborted) return;
      projectId = (await createProject(name, folders.some((f) => f.id === folderId) ? folderId : null)).id;
      if (ctl.signal.aborted) { await deleteProject(projectId); return; } // the person left: keep the draft, not an empty project
      await saveGenerateJob(projectId, { mode, text: text.trim(), files: files.flatMap((f) => (f.prepared ? [f.prepared] : [])) });
      clearDraft();
      if (!ctl.signal.aborted) navigate(`/project/${projectId}`);
    } catch (e) {
      if (projectId) await deleteProject(projectId).catch(() => undefined);
      if (ctl.signal.aborted) return;
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const menus: Menu[] = [
    { label: t("app.name"), items: [
      { label: t("dashboard.menu.openSettings"), onClick: () => setSettings("ai") },
      { label: t("settings.sections.about"), onClick: () => setSettings("about") },
    ] },
    { label: t("editor.menu.help"), items: [
      { label: t("editor.help.docs"), onClick: () => window.open(APP.typstDocs, "_blank", "noopener") },
      { label: t("settings.reportIssue"), onClick: () => window.open(APP.issues, "_blank", "noopener") },
    ] },
  ];
  const icon = "rounded-md p-1.5 text-muted hover:bg-sunken hover:text-fg disabled:opacity-40";

  return (
    <div className="flex h-full flex-col">
      <TopBar compact={mobile} menus={menus} leading={<BrandNavigation mode="logo" />} center={<>{t("app.name")} <span className="mx-1">›</span> <span className="text-fg">{t("generate.button")}</span></>} right={<Badge>{t("app.unofficial")}</Badge>} />
      <div className="flex min-h-0 flex-1">
        <AppRail current="generate" onSettings={() => setSettings("ai")} />
        <main className="min-w-0 flex-1 overflow-y-auto"
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (draft.loaded && !busy) addFiles(Array.from(e.dataTransfer.files)); }}>
          <div className={`mx-auto flex max-w-2xl flex-col ${mobile ? "px-4 py-8" : "px-6 pb-16 pt-[16vh]"}`}>
            <h1 className="text-center text-2xl font-semibold text-balance">{t("generate.title")}</h1>
            {!configured && (
              <div className="mt-6 flex items-center gap-2 rounded-md border border-line bg-surface p-2.5 text-sm">
                <span className="min-w-0 flex-1">{t("ai.chat.noModel")}</span><Button onClick={() => setSettings("ai")}>{t("ai.openSettings")}</Button>
              </div>
            )}
            <div className="mt-6 rounded-xl border border-line bg-surface">
              <textarea autoFocus rows={4} value={draft.text} disabled={busy || !draft.loaded} onChange={(e) => setDraft({ text: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void create(); }}
                placeholder={t("generate.placeholder")} aria-label={t("generate.placeholder")}
                className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-sm outline-none focus-visible:outline-none" />
              {draft.files.length > 0 && (
                <ul className="flex flex-wrap gap-1.5 px-3 pb-2">
                  {draft.files.map((f) => (
                    <li key={f.id} className={`flex max-w-full items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs ${f.error ? "text-danger" : ""}`}>
                      {f.error ? <AlertTriangle size={12} className="shrink-0" /> : f.prepared ? <Paperclip size={12} className="shrink-0" /> : <Loader2 size={12} className="shrink-0 animate-spin" />}
                      <span className="min-w-0 break-words">{f.error ? t(`ai.attach.${f.error.code}`, { name: f.name, detail: f.error.detail }) : f.name}</span>
                      <button onClick={() => setDraft((d) => ({ files: d.files.filter((x) => x.id !== f.id) }))} disabled={busy} aria-label={t("ai.chat.removeFile", { name: f.name })} title={t("ai.chat.removeFile", { name: f.name })} className="shrink-0 rounded p-0.5 hover:bg-sunken"><X size={12} /></button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
                <input ref={picker} type="file" multiple hidden onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
                <button onClick={() => picker.current?.click()} disabled={busy || !draft.loaded || draft.files.length >= MAX_FILES} aria-label={t("ai.chat.attach")} title={t("ai.chat.attach")} className={icon}><Plus size={18} /></button>
                <div className="inline-flex rounded-md bg-sunken p-0.5" role="group" aria-label={t("generate.mode")}>
                  {(["plan", "direct"] as const).map((m) => (
                    <button key={m} aria-pressed={draft.mode === m} disabled={busy} onClick={() => setDraft({ mode: m })} className={`rounded px-2.5 py-1 text-xs ${draft.mode === m ? "bg-surface text-fg" : "text-muted hover:text-fg"}`}>{t(`generate.${m}`)}</button>
                  ))}
                </div>
                <span className="flex-1" />
                {ai.profiles.length > 0 && (
                  <select aria-label={t("ai.chat.model")} value={ai.activeId ?? ""} disabled={busy} onChange={(e) => setActiveProfile(e.target.value)} className="min-w-0 max-w-[12rem] truncate rounded bg-transparent px-1 py-1 text-xs text-muted hover:bg-sunken">
                    {ai.profiles.map((p) => <option key={p.id} value={p.id}>{p.name || p.model}</option>)}
                  </select>
                )}
                <button onClick={() => void create()} disabled={!ready} aria-label={t(draft.mode === "plan" ? "generate.makePlan" : "generate.create")} title={t(draft.mode === "plan" ? "generate.makePlan" : "generate.create")} className="rounded-md bg-accent p-1.5 text-accent-fg hover:brightness-110 disabled:opacity-40">
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={16} />}
                </button>
              </div>
            </div>
            <div className="mt-2 flex items-start gap-3 px-1 text-xs text-muted">
              <p className="min-w-0 flex-1" aria-live="polite">{busy ? t("generate.creating") : t(`generate.${draft.mode}Hint`)}</p>
              {(draft.text || draft.files.length > 0) && !busy && <button onClick={clearDraft} className="shrink-0 hover:text-fg">{t("generate.clear")}</button>}
            </div>
            {error && <p role="alert" className="mt-3 break-words text-sm text-danger">{error.slice(0, 300)}</p>}
          </div>
        </main>
      </div>
      {settings && <SettingsDialog onClose={() => setSettings(null)} initial={settings} />}
    </div>
  );
}
