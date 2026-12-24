import { useEffect, useState, type ReactNode } from "react";
import { Brush, Code2, Eye, HardDrive, Info, Keyboard, SlidersHorizontal, Sparkles } from "lucide-react";
import { useI18n, locales } from "../i18n";
import { navigate } from "../router";
import { APP } from "../app-info";
import { readableOn, resetSettings, updateSettings, useSettings, type LayoutMode, type Settings, type Theme } from "../storage/settings";
import { PROVIDERS, activeProfile, defaultBaseUrl, newProfile, removeProfile, saveProfile, setActiveProfile, setCustomInstructions, setStreamEdits, useAiSettings, type AiProfile, type ProviderId } from "../ai/settings";
import { readGlobalMemory, writeGlobalMemory } from "../ai/agent/memory";
import { testProfile } from "../ai/providers";
import { ALL_TOOLS, DEFAULT_HIDDEN_TOOLS, TOOL_GROUPS, hiddenToolSet } from "../editor/toolbarConfig";
import { listPackages, removePackage, type PkgRecord } from "../packages/store";
import { listFolders, listProjects } from "../storage/db";
import { backupZip } from "../project/archive";
import { downloadBlob } from "../lib/download";
import { useOfflineStatus } from "../offline/assets";
import { formatBytes } from "../storage/persistence";
import { Dialog } from "./Dialog";
import { Button, Segmented } from "./ui";
import { StorageStatus } from "./StorageStatus";

export const APP_VERSION = APP.version;
const ACCENTS = ["#0e7c86", "#2563eb", "#4f46e5", "#7c3aed", "#c026d3", "#db2777", "#dc2626", "#ea580c", "#ca8a04", "#16a34a"];

export function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-3.5 last:border-0">
      <div className="min-w-0 max-w-md flex-1">
        <div className="text-sm font-medium">{title}</div>
        {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 rounded-full transition-colors ${checked ? "bg-accent" : "bg-line"}`}>
      <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
    </button>
  );
}

const selectCls = "rounded-md border border-line bg-surface px-3 py-1.5 text-sm";

function Select<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select aria-label={label} value={value} className={selectCls}
      onChange={(e) => onChange((typeof value === "number" ? Number(e.target.value) : e.target.value) as T)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function Range({ label, value, min, max, step = 1, unit, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-3">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-40 accent-[var(--accent)]" />
      <span className="w-14 text-right text-sm tabular-nums text-muted">{value}{unit}</span>
    </div>
  );
}

export function AccentPicker() {
  const { t } = useI18n();
  const { accent } = useSettings();
  return (
    <div>
      <div role="radiogroup" aria-label={t("settings.accent")} className="flex flex-wrap items-center gap-2">
        {ACCENTS.map((c) => (
          <button key={c} role="radio" aria-checked={accent.toLowerCase() === c} aria-label={c} title={c} onClick={() => updateSettings({ accent: c })}
            style={{ background: c, color: readableOn(c) }}
            className={`flex size-7 items-center justify-center rounded-full text-xs ${accent.toLowerCase() === c ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : ""}`}>
            {accent.toLowerCase() === c ? "✓" : ""}
          </button>
        ))}
        <label className="ml-1 flex cursor-pointer items-center gap-2 text-xs text-muted">
          <input type="color" value={accent} onChange={(e) => updateSettings({ accent: e.target.value })} aria-label={t("settings.accentCustom")} className="size-7 cursor-pointer rounded border border-line bg-transparent p-0" />
          {t("settings.accentCustom")}
        </label>
      </div>
    </div>
  );
}

/** Theme, accent colour and language: shared by the setup wizard and Settings. */
export function ThemeLanguage() {
  const { t, locale, setLocale } = useI18n();
  const { theme } = useSettings();
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 text-sm font-medium">{t("settings.theme")}</div>
        <Segmented<Theme> label={t("settings.theme")} value={theme} onChange={(v) => updateSettings({ theme: v })}
          options={(["light", "dark", "system"] as const).map((v) => ({ value: v, label: t(`settings.themes.${v}`) }))} />
      </div>
      <div>
        <div className="mb-2 text-sm font-medium">{t("settings.accent")}</div>
        <AccentPicker />
      </div>
      <div>
        <label htmlFor="lang" className="mb-2 block text-sm font-medium">{t("settings.language")}</label>
        <select id="lang" value={locale} onChange={(e) => setLocale(e.target.value)} className={selectCls}>
          {Object.entries(locales).map(([code, l]) => <option key={code} value={code}>{l.label}</option>)}
        </select>
      </div>
    </div>
  );
}

const input = "w-full rounded-md border border-line bg-bg px-3 py-2 text-sm";
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block text-sm font-medium">{label}<div className="mt-1 font-normal">{children}</div>{hint && <div className="mt-1 text-xs font-normal text-muted">{hint}</div>}</label>;
}

/** AI models (bring your own key) and how many rounds one run may use. */
function AiSection() {
  const [memory, setMemory] = useState(readGlobalMemory);
  const { t } = useI18n();
  const ai = useAiSettings();
  const [editing, setEditing] = useState<string | null>(ai.activeId);
  const [test, setTest] = useState<"idle" | "testing" | "ok" | string>("idle");
  const p = ai.profiles.find((x) => x.id === editing) ?? null;
  const meta = p ? PROVIDERS.find((x) => x.id === p.provider)! : null;
  const edit = (patch: Partial<AiProfile>) => { if (p) { saveProfile({ ...p, ...patch }); setTest("idle"); } };
  const runTest = async () => {
    if (!p) return;
    setTest("testing");
    const err = await testProfile(p);
    setTest(err ? `${t(`ai.errors.${err.code}`)}${err.detail ? ` ${err.detail.slice(0, 200)}` : ""}` : "ok");
  };
  return (
    <>
      <p className="border-b border-line py-3.5 text-sm text-muted">{t("settings.ai.intro")}</p>
      <div className="border-b border-line py-3.5">
        <div className="mb-2 text-sm font-medium">{t("settings.ai.models")}</div>
        {ai.profiles.length === 0 && <p className="mb-2 text-sm text-muted">{t("settings.ai.none")}</p>}
        <ul className="space-y-1.5">
          {ai.profiles.map((x) => (
            <li key={x.id}>
              <button onClick={() => { setEditing(x.id); setTest("idle"); }} aria-pressed={editing === x.id}
                className={`flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm ${editing === x.id ? "border-accent bg-accent/5" : "border-line hover:bg-sunken"}`}>
                <span className="min-w-0 flex-1 truncate">{x.name || PROVIDERS.find((v) => v.id === x.provider)!.label}<span className="text-muted"> · {x.model || "—"}</span></span>
                {ai.activeId === x.id && <span className="shrink-0 rounded-full border border-accent/50 px-2 text-[10px] text-accent">{t("settings.ai.inUse")}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-2"><Button onClick={() => { const n = newProfile(); saveProfile(n); setEditing(n.id); setTest("idle"); }}>{t("settings.ai.add")}</Button></div>

        {p && meta && (
          <div className="mt-4 space-y-3 rounded-md border border-line p-3">
            <Field label={t("settings.ai.name")}><input value={p.name} onChange={(e) => edit({ name: e.target.value })} className={input} /></Field>
            <Field label={t("settings.ai.provider")}>
              {/* Choosing a provider fills in its name and address; both can be edited afterwards. */}
              <select value={p.provider} onChange={(e) => { const id = e.target.value as ProviderId; edit({ provider: id, name: PROVIDERS.find((v) => v.id === id)!.label, baseUrl: defaultBaseUrl(id) }); }} className={input}>
                {PROVIDERS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
            </Field>
            <Field label={t("settings.ai.baseUrl")} hint={t("settings.ai.baseUrlHint")}>
              <div className="flex gap-2">
                <input value={p.baseUrl} spellCheck={false} inputMode="url" placeholder={meta.baseUrl} onChange={(e) => edit({ baseUrl: e.target.value })} className={input} />
                {p.baseUrl.trim() !== meta.baseUrl && <Button type="button" onClick={() => edit({ baseUrl: meta.baseUrl })}>{t("settings.ai.baseUrlReset")}</Button>}
              </div>
            </Field>
            <Field label={t("settings.ai.model")}><input value={p.model} placeholder={meta.modelHint} spellCheck={false} onChange={(e) => edit({ model: e.target.value })} className={input} /></Field>
            <Field label={p.provider === "openai-compatible" ? t("settings.ai.apiKeyOptional") : t("settings.ai.apiKey")}>
              <input type="password" autoComplete="off" spellCheck={false} value={p.apiKey} onChange={(e) => edit({ apiKey: e.target.value })} className={input} />
            </Field>
            <div>
              <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={p.acceptsImages} onChange={(e) => edit({ acceptsImages: e.target.checked })} className="size-4 accent-[var(--accent)]" />{t("settings.ai.acceptsImages")}</label>
              <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={p.acceptsPdf} onChange={(e) => edit({ acceptsPdf: e.target.checked })} className="size-4 accent-[var(--accent)]" />{t("settings.ai.acceptsPdf")}</label>
              <p className="mt-1 text-xs text-muted">{t("settings.ai.acceptsHint")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {ai.activeId !== p.id && <Button variant="primary" onClick={() => setActiveProfile(p.id)}>{t("settings.ai.use")}</Button>}
              <Button onClick={() => void runTest()} disabled={test === "testing"}>{test === "testing" ? t("settings.ai.testing") : t("settings.ai.test")}</Button>
              <Button variant="danger" onClick={() => { removeProfile(p.id); setEditing(activeProfile()?.id ?? null); }}>{t("settings.ai.remove")}</Button>
            </div>
            {test === "ok" && <p role="status" className="text-sm text-emerald-600">{t("settings.ai.testOk")}</p>}
            {test !== "ok" && test !== "idle" && test !== "testing" && <p role="alert" className="break-words text-sm text-danger">{test}</p>}
          </div>
        )}
      </div>
      <Row title={t("settings.ai.stream")} hint={t("settings.ai.streamHint")}><Toggle label={t("settings.ai.stream")} checked={ai.streamEdits} onChange={setStreamEdits} /></Row>
      <div className="border-b border-line py-3.5">
        <Field label={t("settings.ai.memory")} hint={t("settings.ai.memoryHint")}>
          <textarea value={memory} rows={5} onChange={(e) => { setMemory(e.target.value); writeGlobalMemory(e.target.value); }} className={input} />
        </Field>
      </div>
      <div className="border-b border-line py-3.5">
        <Field label={t("settings.ai.custom")} hint={t("settings.ai.customHint")}>
          <textarea value={ai.customInstructions} maxLength={4000} rows={4} onChange={(e) => setCustomInstructions(e.target.value)} className={`${input} resize-y`} />
        </Field>
      </div>
    </>
  );
}

/** Which buttons the main toolbar shows: one switch per tool, grouped as on the toolbar itself. */
function ToolbarTools() {
  const { t } = useI18n();
  const s = useSettings();
  const hidden = hiddenToolSet(s.toolbarHidden);
  const save = (next: Iterable<string>) => updateSettings({ toolbarHidden: [...next] });
  const toggle = (id: string, show: boolean) => { const next = new Set(hidden); if (show) next.delete(id); else next.add(id); save(next); };
  return (
    <div className="border-b border-line py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 max-w-md flex-1">
          <div className="text-sm font-medium">{t("settings.toolbarTools")}</div>
          <div className="mt-0.5 text-xs text-muted">{t("settings.toolbarToolsHint")}</div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button type="button" onClick={() => save([])} disabled={!hidden.size}>{t("settings.toolbarShowAll")}</Button>
          <Button type="button" onClick={() => save(ALL_TOOLS.map((x) => x.id))} disabled={hidden.size === ALL_TOOLS.length}>{t("settings.toolbarHideAll")}</Button>
          <Button type="button" onClick={() => save(DEFAULT_HIDDEN_TOOLS)}>{t("settings.toolbarDefault")}</Button>
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {TOOL_GROUPS.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{t(`settings.toolbarGroups.${g.id}`)}</legend>
            <div className="grid grid-cols-1 gap-1.5 min-[480px]:grid-cols-2">
              {g.tools.map((x) => {
                const on = !hidden.has(x.id), Icon = x.icon;
                return (
                  <label key={x.id} className={`flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm ${on ? "border-accent/50 bg-accent/5" : "border-line text-muted"}`}>
                    <input type="checkbox" checked={on} onChange={(e) => toggle(x.id, e.target.checked)} className="size-4 shrink-0 accent-[var(--accent)]" />
                    <Icon size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{t(`editor.toolbar.${x.id}`)}</span>
                    {x.typstOnly && <span className="shrink-0 rounded-full border border-line px-1.5 text-[10px] text-muted">{t("settings.toolbarTypstOnly")}</span>}
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
}

type Section = SettingsSection;
export type SettingsSection = "general" | "appearance" | "editor" | "preview" | "ai" | "storage" | "shortcuts" | "about";
const SECTIONS: { id: Section; icon: ReactNode }[] = [
  { id: "general", icon: <SlidersHorizontal size={16} /> },
  { id: "appearance", icon: <Brush size={16} /> },
  { id: "editor", icon: <Code2 size={16} /> },
  { id: "preview", icon: <Eye size={16} /> },
  { id: "ai", icon: <Sparkles size={16} /> },
  { id: "storage", icon: <HardDrive size={16} /> },
  { id: "shortcuts", icon: <Keyboard size={16} /> },
  { id: "about", icon: <Info size={16} /> },
];

function StorageUsage({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [pkgs, setPkgs] = useState<PkgRecord[]>([]);
  const [projects, setProjects] = useState(0);
  const refresh = () => { void listPackages().then(setPkgs, () => setPkgs([])); void listProjects().then((p) => setProjects(p.length), () => setProjects(0)); };
  useEffect(refresh, []);
  const size = pkgs.reduce((n, p) => n + p.size, 0);
  const off = useOfflineStatus();
  const percent = off.total ? Math.floor((off.loaded / off.total) * 100) : 0;
  const offlineText = off.phase === "ready" ? t("settings.offline.ready", { size: formatBytes(off.total), version: off.version ?? "" })
    : off.phase === "downloading" || off.phase === "checking" ? t("settings.offline.downloading", { percent })
    : off.phase === "unsupported" ? t("settings.offline.unsupported")
    : off.phase === "error" ? t("settings.offline.error") : t("settings.offline.missing");
  return (
    <>
      <Row title={t("settings.offline.title")} hint={offlineText}>
        {/* Updating now happens on the Setup screen: it first clears every old service worker
            and app cache (user data is kept), then re-downloads the current build. */}
        <Button type="button" disabled={off.phase === "downloading" || off.phase === "checking" || off.phase === "unsupported"}
          onClick={() => { onClose(); navigate("/setup?update=1"); }}>
          {t("settings.offline.action")}
        </Button>
      </Row>
      <Row title={t("settings.storageProjects")} hint={t("settings.storageProjectsHint")}><span className="text-sm tabular-nums">{projects}</span></Row>
      <Row title={t("settings.storagePackages")} hint={t("settings.storagePackagesHint", { size: formatBytes(size) })}>
        <div className="flex gap-2">
          <Button onClick={() => { onClose(); navigate("/packages/installed"); }}>{t("settings.managePackages")}</Button>
          <Button disabled={!pkgs.length} onClick={async () => { for (const p of pkgs) await removePackage(p.spec); refresh(); }}>
            {t("settings.clearPackages", { count: pkgs.length })}
          </Button>
        </div>
      </Row>
      <BackupRow />
    </>
  );
}

/** "Download my data": every project, arranged like the dashboard, in one ZIP. */
function BackupRow() {
  const { t } = useI18n();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState("");
  const busy = progress !== null;
  const run = async () => {
    setMessage("");
    try {
      const [projects, folders] = await Promise.all([listProjects(), listFolders()]);
      if (!projects.length) { setMessage(t("settings.backupEmpty")); return; }
      setProgress({ done: 0, total: projects.length });
      const blob = await backupZip(projects, folders, (done, total) => setProgress({ done, total }));
      downloadBlob(blob, `${APP.name}-backup-${new Date().toISOString().slice(0, 10)}.zip`);
      setMessage(t("settings.backupDone", { count: projects.length }));
    } catch (e) {
      setMessage(t("settings.backupFailed", { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setProgress(null);
    }
  };
  return (
    <Row title={t("settings.backup")} hint={message || t("settings.backupHint")}>
      <Button disabled={busy} onClick={() => void run()}>
        {progress ? t("settings.backupBusy", { done: progress.done, total: progress.total }) : t("settings.backupAction")}
      </Button>
    </Row>
  );
}

export function SettingsDialog({ onClose, initial = "general" }: { onClose: () => void; initial?: Section }) {
  const { t } = useI18n();
  const s = useSettings();
  const [section, setSection] = useState<Section>(initial);
  const [confirmReset, setConfirmReset] = useState(false);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => updateSettings({ [k]: v } as Partial<Settings>);

  const shortcuts: [string, string][] = [
    ["Shift + Ctrl + S", t("settings.sc.exportPdf")], ["Ctrl + F", t("settings.sc.find")],
    ["Ctrl + G", t("settings.sc.goto")], ["Ctrl + K", t("settings.sc.link")], ["Ctrl + Z", t("editor.edit.undo")], ["Shift + Ctrl + Z", t("editor.edit.redo")],
    ["Ctrl + /", t("settings.sc.comment")], ["Tab", t("settings.sc.indent")], ["F2", t("settings.sc.rename")], ["Delete", t("settings.sc.delete")],
    ["← → ↑ ↓ Space", t("settings.sc.present")], ["Esc", t("settings.sc.exit")],
  ];

  const body: Record<Section, ReactNode> = {
    general: <>
      <Row title={t("settings.language")} hint={t("settings.languageHint")}><ThemeLanguageSelect /></Row>
      <Row title={t("settings.layout")} hint={t("settings.layoutHint")}>
        <Segmented<LayoutMode> label={t("settings.layout")} value={s.layoutMode} onChange={(v) => set("layoutMode", v)}
          options={(["auto", "desktop", "mobile"] as const).map((v) => ({ value: v, label: t(`settings.layouts.${v}`) }))} />
      </Row>
      <Row title={t("settings.rerunSetup")} hint={t("settings.rerunSetupHint")}><Button onClick={() => { updateSettings({ setupDone: false }); location.hash = "#/"; onClose(); }}>{t("settings.rerunSetup")}</Button></Row>
      <Row title={t("settings.reset")} hint={t("settings.resetHint")}>
        {confirmReset
          ? <div className="flex gap-2"><Button variant="ghost" onClick={() => setConfirmReset(false)}>{t("common.cancel")}</Button><Button variant="danger" onClick={() => { resetSettings(); setConfirmReset(false); }}>{t("settings.resetConfirm")}</Button></div>
          : <Button onClick={() => setConfirmReset(true)}>{t("settings.reset")}</Button>}
      </Row>
    </>,
    appearance: <>
      <Row title={t("settings.theme")}><Segmented<Theme> label={t("settings.theme")} value={s.theme} onChange={(v) => set("theme", v)} options={(["light", "dark", "system"] as const).map((v) => ({ value: v, label: t(`settings.themes.${v}`) }))} /></Row>
      <Row title={t("settings.accent")} hint={t("settings.accentHint")}><AccentPicker /></Row>
    </>,
    editor: <>
      <Row title={t("settings.fontSize")}><Range label={t("settings.fontSize")} value={s.fontSize} min={11} max={24} unit=" px" onChange={(v) => set("fontSize", v)} /></Row>
      <Row title={t("settings.tabSize")}><Segmented<string> label={t("settings.tabSize")} value={String(s.tabSize)} onChange={(v) => set("tabSize", Number(v))} options={["2", "4", "8"].map((v) => ({ value: v, label: v }))} /></Row>
      <Row title={t("settings.wrap")} hint={t("settings.wrapHint")}><Toggle label={t("settings.wrap")} checked={s.wrap} onChange={(v) => set("wrap", v)} /></Row>
      <Row title={t("settings.lineNumbers")}><Toggle label={t("settings.lineNumbers")} checked={s.lineNumbers} onChange={(v) => set("lineNumbers", v)} /></Row>
      <Row title={t("settings.highlightLine")}><Toggle label={t("settings.highlightLine")} checked={s.highlightLine} onChange={(v) => set("highlightLine", v)} /></Row>
      <Row title={t("settings.autoClose")} hint={t("settings.autoCloseHint")}><Toggle label={t("settings.autoClose")} checked={s.autoClose} onChange={(v) => set("autoClose", v)} /></Row>
      <Row title={t("settings.autocomplete")}><Toggle label={t("settings.autocomplete")} checked={s.autocomplete} onChange={(v) => set("autocomplete", v)} /></Row>
      <Row title={t("settings.showToolbar")}><Toggle label={t("settings.showToolbar")} checked={s.showToolbar} onChange={(v) => set("showToolbar", v)} /></Row>
      <ToolbarTools />
    </>,
    ai: <AiSection />,
    preview: <>
      <Row title={t("settings.compileDelay")} hint={t("settings.compileDelayHint")}>
        <Range label={t("settings.compileDelay")} value={s.compileDelay} min={50} max={1000} step={50} unit=" ms" onChange={(v) => set("compileDelay", v)} />
      </Row>
      <Row title={t("settings.defaultZoom")} hint={t("settings.defaultZoomHint")}>
        <Select label={t("settings.defaultZoom")} value={s.defaultZoom} onChange={(v) => set("defaultZoom", v)}
          options={[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => ({ value: v, label: `${v * 100}%` }))} />
      </Row>
      <Row title={t("settings.invert")} hint={t("settings.invertHint")}><Toggle label={t("settings.invert")} checked={s.invertPreview} onChange={(v) => set("invertPreview", v)} /></Row>
    </>,
    storage: <>
      <Row title={t("settings.timelineSnapshots")} hint={t("settings.timelineHint")}>
        <input type="number" min={5} max={1000} value={s.timelineMaxSnapshots} aria-label={t("settings.timelineSnapshots")} onChange={(e) => set("timelineMaxSnapshots", Math.min(1000, Math.max(5, Math.floor(Number(e.target.value)) || 100)))} className="w-24 rounded-md border border-line bg-bg px-3 py-2 text-sm" />
      </Row>
      <Row title={t("settings.timelineMb")} hint={t("settings.timelineMbHint")}>
        <input type="number" min={10} max={5000} value={s.timelineMaxMb} aria-label={t("settings.timelineMb")} onChange={(e) => set("timelineMaxMb", Math.min(5000, Math.max(10, Math.floor(Number(e.target.value)) || 200)))} className="w-24 rounded-md border border-line bg-bg px-3 py-2 text-sm" />
      </Row>
      <div className="py-3.5"><StorageStatus /></div>
      <StorageUsage onClose={onClose} />
    </>,
    shortcuts: <dl className="py-2">{shortcuts.map(([k, d]) => (
      <div key={k} className="flex items-center justify-between border-b border-line py-2.5 text-sm last:border-0"><dt className="text-muted">{d}</dt><dd><kbd className="rounded border border-line bg-sunken px-2 py-0.5 font-mono text-xs">{k}</kbd></dd></div>
    ))}</dl>,
    about: <div className="space-y-4 py-3.5 text-sm">
      <p>{t("settings.aboutBody")}</p>
      <p className="rounded-md border border-line bg-sunken p-3 text-muted">{t("setup.welcome.notice")}</p>
      <dl>
        <Row title={t("settings.version", { version: APP.version })}><span /></Row>
        <Row title={t("settings.source")}><a className="text-accent underline" href={APP.repo} target="_blank" rel="noreferrer">github.com/kyledev29/iLoveTyp</a></Row>
        <Row title={t("settings.reportIssue")}><a className="text-accent underline" href={APP.issues} target="_blank" rel="noreferrer">{t("settings.openIssues")}</a></Row>
        <Row title={t("settings.contact")}><a className="text-accent underline" href={`mailto:${APP.email}`}>{APP.email}</a></Row>
        <Row title={t("settings.licence")} hint={t("settings.licenceHint")}><a className="text-accent underline" href={APP.license} target="_blank" rel="noreferrer">MIT</a></Row>
      </dl>
      <p className="text-xs text-muted">{t("settings.thirdParty")}</p>
    </div>,
  };

  return (
    <Dialog title={t("settings.title")} onClose={onClose} size="xl">
      <div className="flex h-full min-h-0 flex-col sm:flex-row">
        <nav aria-label={t("settings.title")} className="flex shrink-0 gap-1 overflow-x-auto border-b border-line p-2 sm:w-52 sm:flex-col sm:border-b-0 sm:border-r">
          {SECTIONS.map((x) => (
            <button key={x.id} aria-current={section === x.id ? "page" : undefined} onClick={() => setSection(x.id)}
              className={`flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm ${section === x.id ? "bg-sunken font-medium text-accent" : "text-muted hover:bg-sunken hover:text-fg"}`}>
              {x.icon}{t(`settings.sections.${x.id}`)}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-3">
          <h3 className="mb-1 mt-2 text-lg font-semibold">{t(`settings.sections.${section}`)}</h3>
          {body[section]}
        </div>
      </div>
    </Dialog>
  );
}

function ThemeLanguageSelect() {
  const { locale, setLocale, t } = useI18n();
  return (
    <select aria-label={t("settings.language")} value={locale} onChange={(e) => setLocale(e.target.value)} className={selectCls}>
      {Object.entries(locales).map(([code, l]) => <option key={code} value={code}>{l.label}</option>)}
    </select>
  );
}
