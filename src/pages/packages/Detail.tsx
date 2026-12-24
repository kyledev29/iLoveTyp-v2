import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowUpCircle, Check, ChevronDown, ChevronRight, ExternalLink, File as FileIcon, FileQuestion, Folder, Trash2, WifiOff } from "lucide-react";
import { useI18n } from "../../i18n";
import type { CatalogEntry, CatalogState } from "../../packages/catalog";
import { docBase, loadDoc, type DocKind, type DocResult } from "../../packages/docs";
import { GITHUB_URL } from "../../packages/config";
import { buildSourceTree, filesOf, loadPackageFile, loadPackageFileUrl, loadTree, packageFileUrl, usePackageTree, type SourceNode } from "../../packages/tree";
import { cmpVersion, dependentsOf, importLine, installPackage, isManual, useInstalled, useOnline, useTask } from "../../packages/manager";
import { categoryLabel, formatDay } from "../../packages/meta";
import { specKey } from "../../packages/store";
import { formatBytes } from "../../storage/persistence";
import { Badge, Button } from "../../components/ui";
import { Markdown, PlainText } from "../../components/store/Markdown";
import { CreateProjectButton } from "../../components/store/CreateProject";
import { CopyButton, InstallButton, Notice, PackageIcon, Skeleton } from "../../components/store/parts";
import { RemoveDialog } from "../../components/store/RemoveDialog";
import { pkgHref } from "./routes";

const chip = "inline-flex items-center rounded-full border border-line px-2.5 py-0.5 text-xs hover:border-accent";
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const MD_EXT = new Set(["md", "markdown"]);
const extOf = (p: string) => (p.includes(".") ? p.slice(p.lastIndexOf(".") + 1).toLowerCase() : "");

function Info({ label, children }: { label: string; children: ReactNode }) {
  return <div className="py-2.5"><dt className="text-xs text-muted">{label}</dt><dd className="mt-0.5 break-words text-sm">{children}</dd></div>;
}

function Doc({ name, version, kind }: { name: string; version: string; kind: DocKind }) {
  const { t } = useI18n();
  const [doc, setDoc] = useState<DocResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setDoc(null);
    void loadDoc({ name, version }, kind).then((d) => { if (alive) setDoc(d); });
    return () => { alive = false; };
  }, [name, version, kind, attempt]);

  const what = t(kind === "readme" ? "store.doc.readme" : "store.doc.license");
  if (!doc) return <div className="space-y-3"><Skeleton className="h-7 w-1/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-40 w-full" /></div>;
  if (doc.text === null) {
    const offline = doc.problem === "offline";
    return (
      <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
        {offline ? <WifiOff size={26} strokeWidth={1.4} className="mx-auto text-muted" /> : <FileQuestion size={26} strokeWidth={1.4} className="mx-auto text-muted" />}
        <p className="mt-3 text-sm">{doc.problem === "offline" ? t("store.doc.offline", { what }) : doc.problem === "missing" ? t("store.doc.missing", { what }) : t("store.doc.failed", { what })}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {doc.problem !== "missing" && <Button onClick={() => setAttempt((n) => n + 1)}>{t("store.action.retry")}</Button>}
          <a className="inline-flex items-center gap-1.5 rounded-md border border-line px-3.5 py-2 text-sm hover:bg-sunken" href={`${GITHUB_URL}/${name}/${version}`} target="_blank" rel="noopener noreferrer">{t("store.doc.openGithub")}<ExternalLink size={14} /></a>
        </div>
      </div>
    );
  }
  return (
    <>
      {kind === "readme" ? <Markdown text={doc.text} base={docBase({ name, version })} /> : <PlainText text={doc.text} />}
      {doc.source === "installed" && <p className="mt-6 text-xs text-muted">{t("store.doc.fromDevice")}</p>}
    </>
  );
}

/** The text, picture or binary note of one file of the package. */
function FileView({ name, version, path }: { name: string; version: string; path: string }) {
  const { t } = useI18n();
  /** undefined = loading, null = failed; otherwise the file text. */
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [binary, setBinary] = useState(false);
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    setText(undefined); setImgUrl(null); setBinary(false);
    if (IMAGE_EXT.has(extOf(path))) {
      loadPackageFileUrl(name, version, path)
        .then((u) => { if (alive) { url = u; setImgUrl(u); } })
        .catch(() => { if (alive) setText(null); });
      return () => { alive = false; if (url) URL.revokeObjectURL(url); };
    }
    loadPackageFile(name, version, path)
      .then((x) => { if (alive) { if (x !== null && x.includes("\u0000")) setBinary(true); else setText(x); } })
      .catch(() => { if (alive) setText(null); });
    return () => { alive = false; };
  }, [name, version, path]);

  const base = docBase({ name, version });
  const loading = text === undefined && !imgUrl && !binary;
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all text-xs text-muted">{path}</code>
        {typeof text === "string" && <CopyButton text={text} label={t("store.action.copyImport")} copiedLabel={t("store.action.copied")} />}
        <a className="inline-flex items-center gap-1 text-xs text-accent hover:underline" href={packageFileUrl(name, version, path)} target="_blank" rel="noopener noreferrer">GitHub<ExternalLink size={12} /></a>
      </div>
      {loading && <div className="space-y-3"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-32 w-full" /></div>}
      {binary && <Notice>{t("store.files.binary")}</Notice>}
      {imgUrl && <img src={imgUrl} alt={path} className="max-h-96 max-w-full rounded-lg border border-line" loading="lazy" />}
      {typeof text === "string" && (MD_EXT.has(extOf(path)) ? <Markdown text={text} base={base} /> : <PlainText text={text} />)}
      {text === null && !imgUrl && !binary && <p className="text-sm text-muted">{t("store.files.loadFailed")}</p>}
    </div>
  );
}

function TreeRow({ node, depth, selected, expanded, onToggle, onSelect }: {
  node: SourceNode; depth: number; selected: string | null; expanded: Set<string>;
  onToggle: (path: string) => void; onSelect: (path: string) => void;
}) {
  const pad = { paddingLeft: `${depth * 0.9 + 0.5}rem` };
  if (node.kind === "dir") {
    const open = expanded.has(node.path);
    return (
      <div>
        <button style={pad} onClick={() => onToggle(node.path)} className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[13px] text-muted hover:bg-sunken hover:text-fg">
          {open ? <ChevronDown size={13} className="shrink-0" /> : <ChevronRight size={13} className="shrink-0" />}
          <Folder size={13} className="shrink-0" /><span className="truncate">{node.name}</span>
        </button>
        {open && node.children?.map((c) => <TreeRow key={c.path} node={c} depth={depth + 1} selected={selected} expanded={expanded} onToggle={onToggle} onSelect={onSelect} />)}
      </div>
    );
  }
  const active = selected === node.path;
  return (
    <button style={pad} onClick={() => onSelect(node.path)} className={`flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[13px] hover:bg-sunken ${active ? "bg-accent/10 font-medium text-fg" : "text-muted"}`}>
      <FileIcon size={13} className="shrink-0" /><span className="truncate">{node.name}</span>
    </button>
  );
}

/** The source tree of one package version, rebuilt from the package file index. */
function FilesTab({ name, version }: { name: string; version: string }) {
  const { t } = useI18n();
  const tree = usePackageTree();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(() => new Set([""]));

  useEffect(() => { void loadTree(); }, [attempt]);
  const files = useMemo(() => filesOf(tree.tree, name, version), [tree, name, version]);
  const nodes = useMemo(() => (files.length ? buildSourceTree(files) : []), [files]);
  useEffect(() => {
    setSelected(files.includes("typst.toml") ? "typst.toml" : nodes.find((n) => n.kind === "file")?.path ?? null);
    setExpanded(new Set([""]));
  }, [name, version, nodes, files]);

  const toggle = (path: string) => setExpanded((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });

  if (tree.status === "loading" || tree.status === "idle")
    return <div className="space-y-3"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-40 w-full" /></div>;
  if (!files.length) {
    const offline = tree.refreshError === "offline";
    return (
      <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center">
        {offline ? <WifiOff size={26} strokeWidth={1.4} className="mx-auto text-muted" /> : <FileQuestion size={26} strokeWidth={1.4} className="mx-auto text-muted" />}
        <p className="mt-3 text-sm">{offline ? t("store.files.offline") : tree.refreshError === "failed" ? t("store.files.failed") : t("store.files.empty", { name })}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button onClick={() => setAttempt((n) => n + 1)}>{t("store.action.retry")}</Button>
          <a className="inline-flex items-center gap-1.5 rounded-md border border-line px-3.5 py-2 text-sm hover:bg-sunken" href={`${GITHUB_URL}/${name}/${version}`} target="_blank" rel="noopener noreferrer">{t("store.files.openGithub")}<ExternalLink size={14} /></a>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <div className="min-w-0">
        <p className="mb-1.5 px-1 text-xs text-muted">{t("store.files.count", { count: files.filter((f) => !f.endsWith("/")).length })}</p>
        <div className="max-h-[32rem] overflow-auto rounded-xl border border-line bg-surface p-1.5">
          {nodes.map((n) => <TreeRow key={n.path} node={n} depth={0} selected={selected} expanded={expanded} onToggle={toggle} onSelect={setSelected} />)}
        </div>
      </div>
      <div className="min-w-0 rounded-xl border border-line bg-surface p-4">
        {selected ? <FileView name={name} version={version} path={selected} /> : <p className="text-sm text-muted">{t("store.files.pick")}</p>}
      </div>
    </div>
  );
}

export default function Detail({ catalog, name, version }: { catalog: CatalogState; name: string; version?: string }) {
  const { t, locale } = useI18n();
  const { records, loading } = useInstalled();
  const online = useOnline();
  const [tab, setTab] = useState<DocKind | "files">("readme");
  const [removing, setRemoving] = useState(false);

  const latest = catalog.byName.get(name);
  const mine = useMemo(() => records.filter((r) => r.spec.name === name), [records, name]);
  const shown = version ?? latest?.version ?? mine[0]?.spec.version;
  useEffect(() => setTab("readme"), [name, shown]);
  const task = useTask(shown ? { namespace: "preview", name, version: shown } : null);

  if (!shown || (!latest && !mine.length)) {
    const waiting = catalog.status === "loading" || loading;
    return waiting
      ? <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-64" /></div>
      : (
        <div className="rounded-xl border border-dashed border-line px-6 py-14 text-center">
          <p className="font-medium">{t("store.detail.notFound", { name })}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">{catalog.status === "error" ? t("store.detail.notFoundOffline") : t("store.detail.notFoundBody")}</p>
          <a href={pkgHref("/browse")} className="mt-5 inline-flex rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-accent-fg hover:brightness-110">{t("store.installed.browse")}</a>
        </div>
      );
  }

  // The page describes one version. The catalog knows the latest; an older installed version reuses its metadata.
  const entry: CatalogEntry = latest
    ? { ...latest, version: shown }
    : { name, version: shown, updatedAt: 0, authors: [], license: "", description: "", homepage: null, repository: null, keywords: [], categories: [], disciplines: [], thumbnail: null, template: null, kind: "package" };
  const isLatest = !latest || latest.version === shown;
  const spec = { namespace: "preview", name, version: shown };
  const rec = records.find((r) => r.key === specKey(spec));
  const installedOlder = latest && !rec ? mine.filter((r) => isManual(r) && cmpVersion(r.spec.version, latest.version) < 0).sort((a, b) => cmpVersion(b.spec.version, a.spec.version))[0] : undefined;
  const users = rec ? dependentsOf(records, rec.spec) : [];

  return (
    <div>
      <nav className="mb-4 text-sm text-muted" aria-label="Breadcrumb">
        <a href={pkgHref()} className="hover:text-fg">{t("store.nav.discover")}</a><span className="mx-1.5">/</span>
        {entry.categories[0] && <><a href={pkgHref("/browse", { cat: entry.categories[0] })} className="hover:text-fg">{categoryLabel(entry.categories[0])}</a><span className="mx-1.5">/</span></>}
        <span className="text-fg">{name}</span>
      </nav>

      <header className="flex flex-wrap items-start gap-5">
        <PackageIcon entry={entry} size={128} />
        <div className="min-w-0 flex-1 basis-72">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="break-words text-3xl font-bold tracking-tight">{name}</h1>
            <span className="text-sm text-muted">{shown}</span>
            <Badge>{t(entry.kind === "template" ? "store.kind.template" : "store.kind.package")}</Badge>
          </div>
          {entry.description && <p className="mt-1.5 max-w-2xl text-base text-muted">{entry.description}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <CreateProjectButton entry={entry} disabled={!rec && !online} />
            {rec && isManual(rec) ? (
              <>
                <span className="inline-flex items-center gap-1.5 px-1 text-sm font-medium text-accent"><Check size={16} />{t("store.action.installed")}</span>
                <Button onClick={() => setRemoving(true)}><Trash2 size={15} />{t("store.action.remove")}</Button>
              </>
            ) : <InstallButton name={name} version={shown} secondary={!!entry.template} />}
            <CopyButton text={importLine(entry)} label={t("store.action.copyImport")} copiedLabel={t("store.action.copied")} />
          </div>
          {task?.phase === "error" && <p role="alert" className="mt-3 text-sm text-danger">{task.error}</p>}
        </div>
      </header>

      <div className="mt-5 space-y-2.5">
        {rec && !isManual(rec) && <Notice>{t("store.detail.cachedNote")}</Notice>}
        {!isLatest && latest && <Notice tone="warn"><AlertTriangle size={14} className="mr-1.5 inline -mt-0.5" />{t("store.detail.olderVersion", { version: shown, latest: latest.version })} <a className="font-medium text-accent hover:underline" href={pkgHref(`/p/${name}`)}>{t("store.detail.viewLatest")}</a></Notice>}
        {installedOlder && isLatest && (
          <Notice><ArrowUpCircle size={14} className="mr-1.5 inline -mt-0.5" />{t("store.detail.updateNote", { installed: installedOlder.spec.version, latest: shown })}
            {online && <button className="ml-2 font-medium text-accent hover:underline" onClick={() => void installPackage(spec).catch(() => undefined)}>{t("store.action.update", { version: shown })}</button>}</Notice>
        )}
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 lg:order-1">
          <div role="tablist" className="mb-5 flex gap-1 border-b border-line">
            {(["readme", "license", "files"] as const).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`-mb-px border-b-2 px-3.5 py-2 text-sm ${tab === k ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"}`}>
                {t(k === "readme" ? "store.doc.readme" : k === "license" ? "store.doc.license" : "store.doc.files")}
              </button>
            ))}
          </div>
          <div role="tabpanel">{tab === "files" ? <FilesTab name={name} version={shown} /> : <Doc name={name} version={shown} kind={tab} />}</div>
        </div>

        <aside className="lg:order-2" aria-label={t("store.detail.info")}>
          <dl className="divide-y divide-line rounded-xl border border-line bg-surface px-4">
            <Info label={t("store.detail.version")}>{shown}</Info>
            {entry.license && <Info label={t("store.detail.license")}>{entry.license}</Info>}
            {entry.updatedAt > 0 && <Info label={t("store.detail.updated")}>{formatDay(entry.updatedAt, locale)}</Info>}
            {entry.authors.length > 0 && <Info label={t("store.detail.authors")}>{entry.authors.map((a) => a.replace(/\s*<[^>]*>/, "")).join(", ")}</Info>}
            {entry.categories.length > 0 && <Info label={t("store.detail.categories")}><div className="flex flex-wrap gap-1.5">{entry.categories.map((c) => <a key={c} className={chip} href={pkgHref("/browse", { cat: c })}>{categoryLabel(c)}</a>)}</div></Info>}
            {entry.disciplines.length > 0 && <Info label={t("store.detail.disciplines")}><div className="flex flex-wrap gap-1.5">{entry.disciplines.map((c) => <a key={c} className={chip} href={pkgHref("/browse", { disc: c })}>{categoryLabel(c)}</a>)}</div></Info>}
            {entry.keywords.length > 0 && <Info label={t("store.detail.keywords")}><div className="flex flex-wrap gap-1.5">{entry.keywords.map((c) => <a key={c} className={chip} href={pkgHref("/browse", { q: c })}>{c}</a>)}</div></Info>}
            {rec && <Info label={t("store.detail.onDevice")}>{formatBytes(rec.size)}</Info>}
            {rec && (
              <Info label={t("store.detail.dependencies")}>
                {rec.deps === undefined ? <span className="text-muted">…</span>
                  : rec.deps.length === 0 ? <span className="text-muted">{t("store.detail.none")}</span>
                  : <ul className="space-y-0.5">{rec.deps.map((d) => <li key={specKey(d)}><a className="text-accent hover:underline" href={pkgHref(`/p/${d.name}/${d.version}`)}>{d.name} {d.version}</a></li>)}</ul>}
              </Info>
            )}
            {users.length > 0 && <Info label={t("store.detail.requiredBy")}><ul className="space-y-0.5">{users.map((u) => <li key={u.key}><a className="text-accent hover:underline" href={pkgHref(`/p/${u.spec.name}/${u.spec.version}`)}>{u.spec.name} {u.spec.version}</a></li>)}</ul></Info>}
            <Info label={t("store.detail.links")}>
              <ul className="space-y-1">
                {entry.repository && <li><a className="inline-flex items-center gap-1 text-accent hover:underline" href={entry.repository} target="_blank" rel="noopener noreferrer">{t("store.detail.repository")}<ExternalLink size={12} /></a></li>}
                {entry.homepage && <li><a className="inline-flex items-center gap-1 text-accent hover:underline" href={entry.homepage} target="_blank" rel="noopener noreferrer">{t("store.detail.homepage")}<ExternalLink size={12} /></a></li>}
                <li><a className="inline-flex items-center gap-1 text-accent hover:underline" href={`${GITHUB_URL}/${name}/${shown}`} target="_blank" rel="noopener noreferrer">{t("store.detail.source")}<ExternalLink size={12} /></a></li>
              </ul>
            </Info>
          </dl>
        </aside>
      </div>

      {removing && rec && <RemoveDialog rec={rec} records={records} onClose={() => setRemoving(false)} />}
    </div>
  );
}
