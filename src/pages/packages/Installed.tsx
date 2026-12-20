import { useEffect, useMemo, useState } from "react";
import { ArrowUpCircle, Loader2, PackageOpen, Search, Trash2 } from "lucide-react";
import { useI18n } from "../../i18n";
import type { CatalogState } from "../../packages/catalog";
import { backfillDeps, clearAutoCache, cmpVersion, dependentsOf, installPackage, isManual, useInstalled, useOnline, useTask } from "../../packages/manager";
import { formatDay } from "../../packages/meta";
import { patchPackage, type PkgMeta } from "../../packages/store";
import { pendingUpdates } from "../../packages/updates";
import { formatBytes } from "../../storage/persistence";
import { Badge, Button, Segmented } from "../../components/ui";
import { Dialog } from "../../components/Dialog";
import { PackageIcon, Skeleton } from "../../components/store/parts";
import { RemoveDialog } from "../../components/store/RemoveDialog";
import { pkgHref, pkgPath, replaceRoute } from "./routes";

type Filter = "all" | "manual" | "auto" | "updates";

function UpdateButton({ rec, to }: { rec: PkgMeta; to: { name: string; version: string } }) {
  const { t } = useI18n();
  const online = useOnline();
  const spec = { namespace: "preview", name: to.name, version: to.version };
  const task = useTask(spec);
  if (task?.phase === "downloading") {
    const pct = task.total ? ` ${Math.floor((task.received / task.total) * 100)}%` : "";
    return <Button disabled><Loader2 size={15} className="animate-spin" />{t("store.action.installing")}{pct}</Button>;
  }
  return (
    <Button variant="primary" disabled={!online} title={task?.error ?? (online ? undefined : t("store.offlineHint"))} aria-label={`${t("store.action.update", { version: to.version })}: ${rec.spec.name}`}
      onClick={() => void installPackage(spec).catch(() => undefined)}>
      <ArrowUpCircle size={15} />{task?.phase === "error" ? t("store.action.retry") : t("store.action.update", { version: to.version })}
    </Button>
  );
}

export default function Installed({ catalog, params }: { catalog: CatalogState; params: URLSearchParams }) {
  const { t, locale } = useI18n();
  const { records, loading } = useInstalled();
  const online = useOnline();
  const [q, setQ] = useState("");
  const [removing, setRemoving] = useState<PkgMeta | null>(null);
  const [clearing, setClearing] = useState(false);
  const filter = (["manual", "auto", "updates"].includes(params.get("filter") ?? "") ? params.get("filter") : "all") as Filter;

  // Records written before dependencies were tracked get theirs computed once.
  useEffect(() => { if (records.some((r) => !r.deps)) void backfillDeps(records); }, [records]);

  const updates = useMemo(() => pendingUpdates(records, catalog.byName), [records, catalog.byName]);
  const autoCount = records.filter((r) => !isManual(r)).length;
  const total = records.reduce((n, r) => n + r.size, 0);
  const needle = q.trim().toLowerCase();
  const rows = records.filter((r) =>
    (filter === "all" || (filter === "manual" && isManual(r)) || (filter === "auto" && !isManual(r)) || (filter === "updates" && updates.has(r.key)))
    && (!needle || r.spec.name.toLowerCase().includes(needle) || (catalog.byName.get(r.spec.name)?.description ?? "").toLowerCase().includes(needle)));

  const setFilter = (f: Filter) => replaceRoute(pkgPath("/installed", { filter: f === "all" ? undefined : f }));

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("store.installed.title")}</h1>
          <p className="mt-0.5 text-sm text-muted">{t("store.installed.summary", { count: records.length, size: formatBytes(total) })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {updates.size > 0 && (
            <Button variant="primary" disabled={!online} onClick={async () => { for (const latest of updates.values()) await installPackage({ namespace: "preview", name: latest.name, version: latest.version }).catch(() => undefined); }}>
              <ArrowUpCircle size={15} />{t("store.installed.updateAll", { count: updates.size })}
            </Button>
          )}
          <Button disabled={!autoCount} onClick={() => setClearing(true)}><Trash2 size={15} />{t("store.installed.clearCache", { count: autoCount })}</Button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Segmented<Filter> label={t("store.installed.filter")} value={filter} onChange={setFilter} options={[
          { value: "all", label: t("store.installed.filters.all") },
          { value: "manual", label: t("store.installed.filters.manual") },
          { value: "auto", label: t("store.installed.filters.auto") },
          { value: "updates", label: updates.size ? `${t("store.installed.filters.updates")} (${updates.size})` : t("store.installed.filters.updates") },
        ]} />
        <div className="relative min-w-48 max-w-sm flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("store.installed.search")} aria-label={t("store.installed.search")}
            className="w-full rounded-md border border-line bg-surface py-2 pl-9 pr-3 text-sm placeholder:text-muted" />
        </div>
      </div>

      {loading ? (
        <div className="mt-5 space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : records.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-line px-6 py-14 text-center">
          <PackageOpen size={32} strokeWidth={1.4} className="mx-auto text-muted" />
          <p className="mt-3 font-medium">{t("store.installed.empty")}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">{t("store.installed.emptyBody")}</p>
          <a href={pkgHref("/browse")} className="mt-5 inline-flex items-center rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-accent-fg hover:brightness-110">{t("store.installed.browse")}</a>
        </div>
      ) : rows.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted">{t("store.installed.noMatch")}</p>
      ) : (
        <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-surface">
          {rows.map((r) => {
            const entry = catalog.byName.get(r.spec.name);
            const update = updates.get(r.key);
            const newer = !update && entry && cmpVersion(entry.version, r.spec.version) > 0 ? entry : null;
            const users = dependentsOf(records, r.spec);
            const olderThanInstalled = records.some((o) => o.spec.name === r.spec.name && cmpVersion(o.spec.version, r.spec.version) > 0);
            return (
              <li key={r.key} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
                <PackageIcon entry={{ name: r.spec.name, version: r.spec.version, thumbnail: entry && entry.version === r.spec.version ? entry.thumbnail : null, kind: entry?.kind ?? "package" }} size={64} />
                <div className="min-w-0 flex-1 basis-60">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <a href={pkgHref(`/p/${r.spec.name}/${r.spec.version}`)} className="text-[15px] font-semibold hover:underline">{r.spec.name}</a>
                    <span className="text-xs text-muted">{r.spec.version}</span>
                    <Badge>{isManual(r) ? t("store.installed.origin.manual") : t("store.installed.origin.auto")}</Badge>
                    {olderThanInstalled && <Badge>{t("store.installed.older")}</Badge>}
                  </div>
                  <p className="mt-0.5 line-clamp-1 text-sm text-muted">{entry?.description || (isManual(r) ? "" : t("store.installed.autoHint"))}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {[formatBytes(r.size), t("store.installed.since", { date: formatDay(r.installedAt, locale) }), users.length ? t("store.installed.requiredBy", { names: users.map((u) => u.spec.name).join(", ") }) : ""].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {update && <UpdateButton rec={r} to={update} />}
                  {newer && !olderThanInstalled && <span className="text-xs text-muted">{t("store.installed.latest", { version: newer.version })}</span>}
                  {!isManual(r) && <Button onClick={() => void patchPackage(r.spec, { origin: "manual" })} title={t("store.installed.keepHint")}>{t("store.action.keep")}</Button>}
                  <Button variant="secondary" onClick={() => setRemoving(r)} aria-label={`${t("store.action.remove")} ${r.spec.name} ${r.spec.version}`}>{t("store.action.remove")}</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-5 text-xs text-muted">{t("store.installed.note")}</p>

      {removing && <RemoveDialog rec={removing} records={records} onClose={() => setRemoving(null)} />}
      {clearing && (
        <Dialog title={t("store.installed.clearTitle")} onClose={() => setClearing(false)}
          footer={<><Button variant="ghost" onClick={() => setClearing(false)}>{t("common.cancel")}</Button>
            <Button variant="danger" onClick={async () => { await clearAutoCache(records); setClearing(false); }}>{t("store.installed.clearConfirm", { count: autoCount })}</Button></>}>
          <p className="text-sm text-muted">{t("store.installed.clearBody")}</p>
        </Dialog>
      )}
    </div>
  );
}

