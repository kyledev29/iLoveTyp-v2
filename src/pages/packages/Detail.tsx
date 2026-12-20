import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowUpCircle, Check, ExternalLink, FileQuestion, Trash2, WifiOff } from "lucide-react";
import { useI18n } from "../../i18n";
import type { CatalogEntry, CatalogState } from "../../packages/catalog";
import { docBase, loadDoc, type DocKind, type DocResult } from "../../packages/docs";
import { GITHUB_URL } from "../../packages/config";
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

export default function Detail({ catalog, name, version }: { catalog: CatalogState; name: string; version?: string }) {
  const { t, locale } = useI18n();
  const { records, loading } = useInstalled();
  const online = useOnline();
  const [tab, setTab] = useState<DocKind>("readme");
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
            {(["readme", "license"] as DocKind[]).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`-mb-px border-b-2 px-3.5 py-2 text-sm ${tab === k ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"}`}>
                {t(k === "readme" ? "store.doc.readme" : "store.doc.license")}
              </button>
            ))}
          </div>
          <div role="tabpanel"><Doc name={name} version={shown} kind={tab} /></div>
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
