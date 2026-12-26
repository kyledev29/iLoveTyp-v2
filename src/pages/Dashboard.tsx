import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FilePlus2, FolderPlus, Layers, LayoutGrid, List, Search, Sparkles } from "lucide-react";
import { useI18n } from "../i18n";
import { updateSettings, useIsMobile, useSettings, type LayoutMode, type SortBy, type Theme } from "../storage/settings";
import { createFolder, createProject, deleteProject, duplicateProject, renameProject, useLibrary, type Project } from "../storage/db";
import { navigate } from "../router";
import { Badge, Button, BrandNavigation } from "../components/ui";
import { TopBar } from "../components/TopBar";
import { AppRail, RailButton } from "../components/AppRail";
import type { Menu } from "../components/MenuBar";
import { APP } from "../app-info";
import { Dialog } from "../components/Dialog";
import { SettingsDialog } from "../components/SettingsDialog";
import GenerateDialog from "../components/GenerateDialog";
import { FolderCard, ProjectCard } from "../components/ProjectCard";
import { downloadBlob, safeFileName } from "../lib/download";
import { projectZip } from "../project/archive";

type Modal =
  | { kind: "new-project" }
  | { kind: "new-folder" }
  | { kind: "generate" }
  | { kind: "rename"; project: Project }
  | { kind: "delete"; project: Project }
  | { kind: "settings"; section?: "about" | "ai" }
  | null;

export default function Dashboard() {
  const { t } = useI18n();
  const { view, sortBy, sortDir, theme, layoutMode } = useSettings();
  const mobile = useIsMobile();
  const { projects, folders, loading, error, refresh } = useLibrary();
  const [query, setQuery] = useState("");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");

  const downloadProject = async (p: Project) => {
    setNotice("");
    try { downloadBlob(await projectZip(p.id), `${safeFileName(p.name)}.zip`); }
    catch (e) { setNotice(t("project.downloadFailed", { message: e instanceof Error ? e.message : String(e) })); }
  };

  const folder = folders.find((f) => f.id === folderId) ?? null;
  const q = query.trim().toLowerCase();

  const visibleProjects = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const key = (p: Project) => (sortBy === "name" ? p.name.toLowerCase() : sortBy === "created" ? p.createdAt : p.updatedAt);
    return projects
      .filter((p) => (q ? p.name.toLowerCase().includes(q) : p.folderId === (folder?.id ?? null)))
      .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) * dir);
  }, [projects, q, folder, sortBy, sortDir]);

  const visibleFolders = useMemo(
    () => (q || folder ? [] : [...folders].sort((a, b) => a.name.localeCompare(b.name))),
    [folders, q, folder],
  );

  const close = () => setModal(null);
  const openModal = (m: Modal, initial = "") => { setName(initial); setModal(m); };
  const trimmed = name.trim();

  async function submit() {
    if (!modal) return;
    if (modal.kind === "new-project" && trimmed) {
      const p = await createProject(trimmed, folder?.id ?? null);
      close();
      navigate(`/project/${p.id}`);
      return;
    }
    if (modal.kind === "new-folder" && trimmed) await createFolder(trimmed);
    if (modal.kind === "rename" && trimmed) await renameProject(modal.project, trimmed);
    if (modal.kind === "delete") await deleteProject(modal.project.id);
    close();
    await refresh();
  }

  const sortOptions: { by: SortBy; label: string }[] = [
    { by: "modified", label: t("dashboard.sort.modified") },
    { by: "created", label: t("dashboard.sort.created") },
    { by: "name", label: t("dashboard.sort.name") },
  ];
  const isEmpty = !loading && !error && projects.length === 0 && folders.length === 0;
  const noResults = !loading && !isEmpty && visibleProjects.length === 0 && visibleFolders.length === 0;

  const sortLabel = (by: SortBy) => sortOptions.find((o) => o.by === by)!.label;
  const menus: Menu[] = [
    { label: t("app.name"), items: [
      { label: t("dashboard.menu.openSettings"), onClick: () => openModal({ kind: "settings" }) },
      { label: t("settings.sections.about"), onClick: () => openModal({ kind: "settings", section: "about" }) },
    ] },
    { label: t("store.title"), items: [
      { label: t("store.nav.discover"), onClick: () => navigate("/packages") },
      { label: t("store.nav.installed"), onClick: () => navigate("/packages/installed") },
      { label: t("dashboard.fromTemplate"), onClick: () => navigate("/packages/browse?kind=template") },
    ] },
    { label: t("dashboard.menu.project"), items: [
      { label: t("generate.menu"), onClick: () => openModal({ kind: "generate" }) },
      { label: t("dashboard.menu.newProject"), onClick: () => openModal({ kind: "new-project" }, t("project.defaultName")) },
      { label: t("dashboard.menu.newFolder"), onClick: () => openModal({ kind: "new-folder" }, t("project.defaultFolderName")) },
      "sep",
      { label: t("dashboard.menu.import"), disabled: true, onClick: () => undefined },
    ] },
    { label: t("editor.menu.view"), items: [
      { label: t("dashboard.gridView"), checked: view === "grid", onClick: () => updateSettings({ view: "grid" }) },
      { label: t("dashboard.listView"), checked: view === "list", onClick: () => updateSettings({ view: "list" }) },
      "sep",
      { label: t("dashboard.sortBy"), hint: sortLabel(sortBy), items: [
        ...sortOptions.map((o) => ({ label: o.label, checked: sortBy === o.by, onClick: () => updateSettings({ sortBy: o.by }) })),
        "sep",
        { label: sortBy === "name" ? t("dashboard.sort.az") : t("dashboard.sort.oldest"), checked: sortDir === "asc", onClick: () => updateSettings({ sortDir: "asc" }) },
        { label: sortBy === "name" ? t("dashboard.sort.za") : t("dashboard.sort.newest"), checked: sortDir === "desc", onClick: () => updateSettings({ sortDir: "desc" }) },
      ] },
      "sep",
      { label: t("settings.theme"), hint: t(`settings.themes.${theme}`), items: (["light", "dark", "system"] as Theme[]).map((v) => ({ label: t(`settings.themes.${v}`), checked: theme === v, onClick: () => updateSettings({ theme: v }) })) },
      { label: t("settings.layout"), hint: t(`settings.layouts.${layoutMode}`), items: (["auto", "desktop", "mobile"] as LayoutMode[]).map((v) => ({ label: t(`settings.layouts.${v}`), checked: layoutMode === v, onClick: () => updateSettings({ layoutMode: v }) })) },
    ] },
    { label: t("editor.menu.help"), items: [
      { label: t("editor.help.docs"), onClick: () => window.open(APP.typstDocs, "_blank", "noopener") },
      { label: t("settings.reportIssue"), onClick: () => window.open(APP.issues, "_blank", "noopener") },
      { label: t("settings.source"), onClick: () => window.open(APP.repo, "_blank", "noopener") },
    ] },
  ];

  return (
    <div className="flex h-full flex-col">
      <TopBar compact={mobile} menus={menus} leading={<BrandNavigation mode="logo" />} center={<>{t("app.name")} <span className="mx-1">›</span> <span className="text-fg">{t("dashboard.myProjects")}</span></>} right={<Badge>{t("app.unofficial")}</Badge>} />
      <div className="flex min-h-0 flex-1">
      <AppRail current="projects" onSettings={() => openModal({ kind: "settings" })} tools={
        <RailButton label={t("nav.newProject")} onClick={() => openModal({ kind: "new-project" }, t("project.defaultName"))}><FilePlus2 size={19} /></RailButton>
      } />

      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className={`mx-auto max-w-6xl ${mobile ? "px-4 py-4" : "px-6 py-6"}`}>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-md">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("dashboard.search")}
                aria-label={t("dashboard.search")}
                className="w-full rounded-md border border-line bg-surface py-2.5 pl-9 pr-3 text-sm placeholder:text-muted"
              />
            </div>
          </header>

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              onClick={() => openModal({ kind: "generate" })}
              className={`flex items-center gap-3 rounded-lg border border-accent bg-surface px-4 py-3.5 text-left hover:bg-sunken ${mobile ? "w-full" : "w-72"}`}
            >
              <Sparkles size={20} className="text-accent" />
              <span>
                <span className="block text-sm font-semibold">{t("generate.button")}</span>
                <span className="block text-xs text-muted">{t("generate.hint")}</span>
              </span>
            </button>
            <button
              onClick={() => openModal({ kind: "new-project" }, t("project.defaultName"))}
              className={`flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3.5 text-left hover:border-accent ${mobile ? "w-full" : "w-72"}`}
            >
              <FilePlus2 size={20} className="text-accent" />
              <span>
                <span className="block text-sm font-semibold">{t("dashboard.emptyProject")}</span>
                <span className="block text-xs text-muted">{t("dashboard.emptyProjectHint")}</span>
              </span>
            </button>
            <button
              onClick={() => navigate("/packages/browse?kind=template")}
              className={`flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3.5 text-left hover:border-accent ${mobile ? "w-full" : "w-72"}`}
            >
              <Layers size={20} className="text-accent" />
              <span className="flex-1">
                <span className="block text-sm font-semibold">{t("dashboard.fromTemplate")}</span>
                <span className="block text-xs text-muted">{t("dashboard.fromTemplateHint")}</span>
              </span>
            </button>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
            <h1 className="flex items-center gap-1.5 text-lg font-semibold">
              <button onClick={() => setFolderId(null)} className={folder ? "text-muted hover:text-fg" : ""}>{t("dashboard.myProjects")}</button>
              {folder && (<><ChevronRight size={16} className="text-muted" /><span>{folder.name}</span></>)}
            </h1>
            <div className={`flex items-center gap-2 ${mobile ? "w-full flex-wrap" : ""}`}>
              <Button className="whitespace-nowrap" onClick={() => openModal({ kind: "new-folder" }, t("project.defaultFolderName"))}>
                <FolderPlus size={16} /> {t("dashboard.newFolder")}
              </Button>
              <div className="inline-flex rounded-md border border-line bg-surface p-0.5" role="group">
                {([["grid", LayoutGrid, "dashboard.gridView"], ["list", List, "dashboard.listView"]] as const).map(([v, Icon, label]) => (
                  <button
                    key={v}
                    aria-label={t(label)}
                    title={t(label)}
                    aria-pressed={view === v}
                    onClick={() => updateSettings({ view: v })}
                    className={`rounded p-1.5 ${view === v ? "bg-sunken text-accent" : "text-muted hover:text-fg"}`}
                  >
                    <Icon size={16} />
                  </button>
                ))}
              </div>
              <label className={`relative ${mobile ? "min-w-0 flex-1" : ""}`}>
                <span className="sr-only">{t("dashboard.sortBy")}</span>
                <select
                  value={`${sortBy}:${sortDir}`}
                  onChange={(e) => {
                    const [by, dir] = e.target.value.split(":") as [SortBy, "asc" | "desc"];
                    updateSettings({ sortBy: by, sortDir: dir });
                  }}
                  className={`appearance-none rounded-md border border-line bg-surface py-2 pl-3 pr-8 text-sm ${mobile ? "w-full truncate" : ""}`}
                >
                  {sortOptions.flatMap((o) => [
                    <option key={`${o.by}:desc`} value={`${o.by}:desc`}>
                      {o.label}, {o.by === "name" ? t("dashboard.sort.za") : t("dashboard.sort.newest")}
                    </option>,
                    <option key={`${o.by}:asc`} value={`${o.by}:asc`}>
                      {o.label}, {o.by === "name" ? t("dashboard.sort.az") : t("dashboard.sort.oldest")}
                    </option>,
                  ])}
                </select>
                <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
              </label>
            </div>
          </div>

          <section className="mt-5" aria-live="polite">
            {error && <p role="alert" className="text-sm text-danger">{t("dashboard.loadError")}</p>}
            {notice && <p role="alert" className="text-sm text-danger">{notice} <button className="underline" onClick={() => setNotice("")}>{t("common.close")}</button></p>}
            {isEmpty && (
              <div className="rounded-lg border border-dashed border-line px-6 py-14 text-center">
                <p className="font-medium">{t("dashboard.emptyTitle")}</p>
                <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{t("dashboard.emptyBody")}</p>
                <Button variant="primary" className="mt-5" onClick={() => openModal({ kind: "new-project" }, t("project.defaultName"))}>
                  <FilePlus2 size={16} /> {t("dashboard.emptyProject")}
                </Button>
              </div>
            )}
            {noResults && (
              <div className="py-10 text-center">
                <p className="font-medium">{q ? t("dashboard.noResultsTitle", { query }) : t("dashboard.folderEmpty")}</p>
                {q && <p className="mt-1 text-sm text-muted">{t("dashboard.noResultsBody")}</p>}
              </div>
            )}
            <div className={view === "grid" ? (mobile ? "grid grid-cols-2 gap-4" : "flex flex-wrap gap-6") : "border-t border-line"}>
              {visibleFolders.map((f) => (
                <FolderCard key={f.id} folder={f} view={view} compact={mobile} count={projects.filter((p) => p.folderId === f.id).length} onOpen={() => setFolderId(f.id)} />
              ))}
              {visibleProjects.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  view={view}
                  compact={mobile}
                  onOpen={() => navigate(`/project/${p.id}`)}
                  onDownload={() => void downloadProject(p)}
                  onDuplicate={async () => { await duplicateProject(p, `${p.name} (${t("project.copySuffix")})`); await refresh(); }}
                  onRename={() => openModal({ kind: "rename", project: p }, p.name)}
                  onDelete={() => openModal({ kind: "delete", project: p })}
                />
              ))}
            </div>
          </section>
        </div>
      </main>

      </div>
      {modal?.kind === "settings" && <SettingsDialog onClose={close} initial={modal.section} />}

      {modal?.kind === "generate" && <GenerateDialog folderId={folder?.id ?? null} onClose={close} onSettings={() => openModal({ kind: "settings", section: "ai" })} />}

      {modal && modal.kind !== "settings" && modal.kind !== "generate" && (
        <Dialog
          title={
            modal.kind === "new-project" ? t("project.newTitle")
            : modal.kind === "new-folder" ? t("project.folderTitle")
            : modal.kind === "rename" ? t("project.renameTitle")
            : t("project.deleteTitle", { name: modal.project.name })
          }
          onClose={close}
          footer={
            <>
              <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
              <Button
                variant={modal.kind === "delete" ? "danger" : "primary"}
                disabled={modal.kind !== "delete" && !trimmed}
                onClick={submit}
              >
                {modal.kind === "delete" ? t("common.delete") : modal.kind === "rename" ? t("common.save") : t("common.create")}
              </Button>
            </>
          }
        >
          {modal.kind === "delete" ? (
            <p className="text-sm text-muted">{t("project.deleteBody")}</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              <label htmlFor="name" className="mb-1.5 block text-sm font-medium">
                {modal.kind === "new-folder" ? t("project.folderNameLabel") : t("project.nameLabel")}
              </label>
              <input
                id="name"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-md border border-line bg-bg px-3 py-2 text-sm"
              />
            </form>
          )}
        </Dialog>
      )}
    </div>
  );
}
