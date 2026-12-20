import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpCircle, Compass, HardDrive, LayoutGrid, Loader2, RefreshCw, WifiOff } from "lucide-react";
import { useI18n } from "../i18n";
import { useIsMobile } from "../storage/settings";
import { leavePackages } from "../router";
import { APP } from "../app-info";
import { useCatalog } from "../packages/catalog";
import { useInstalled } from "../packages/manager";
import { formatAgo } from "../packages/meta";
import { pendingUpdates } from "../packages/updates";
import { Badge, BrandNavigation, Button } from "../components/ui";
import { TopBar } from "../components/TopBar";
import { AppRail } from "../components/AppRail";
import { SettingsDialog } from "../components/SettingsDialog";
import type { Menu } from "../components/MenuBar";
import { Notice, Skeleton } from "../components/store/parts";
import { parseRoute, pkgHref } from "./packages/routes";
import Home from "./packages/Home";
import Browse from "./packages/Browse";
import Installed from "./packages/Installed";
import Detail from "./packages/Detail";

function NavItem({ href, icon, label, count, active }: { href: string; icon: ReactNode; label: string; count?: number; active: boolean }) {
  return (
    <a href={href} aria-current={active ? "page" : undefined}
      className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm ${active ? "bg-sunken font-medium text-fg" : "text-muted hover:bg-sunken hover:text-fg"}`}>
      <span className={active ? "text-accent" : ""}>{icon}</span>
      <span className="flex-1">{label}</span>
      {!!count && <span className="rounded-full bg-accent px-1.5 py-px text-[11px] font-medium leading-4 text-accent-fg">{count}</span>}
    </a>
  );
}

/** Shows the catalog problem (offline, failed) when there is nothing to show yet. */
function Gate({ catalog, children }: { catalog: ReturnType<typeof useCatalog>; children: ReactNode }) {
  const { t } = useI18n();
  if (catalog.entries.length) return <>{children}</>;
  if (catalog.status === "error") {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-xl border border-dashed border-line px-6 py-12 text-center">
        <WifiOff size={30} strokeWidth={1.4} className="mx-auto text-muted" />
        <p className="mt-3 font-medium">{t("store.catalog.errorTitle")}</p>
        <p className="mt-1 text-sm text-muted">{catalog.refreshError === "offline" ? t("store.catalog.errorOffline") : t("store.catalog.errorFailed")}</p>
        <Button className="mt-5" variant="primary" onClick={catalog.reload}><RefreshCw size={15} />{t("store.catalog.retry")}</Button>
      </div>
    );
  }
  return <div className="space-y-4" aria-busy="true"><Skeleton className="h-56 rounded-2xl" /><Skeleton className="h-12" /><div className="grid gap-3 md:grid-cols-3"><Skeleton className="h-32" /><Skeleton className="h-32" /><Skeleton className="h-32" /></div><p className="text-center text-sm text-muted">{t("store.catalog.loading")}</p></div>;
}

export default function Packages({ route }: { route: string }) {
  const { t, locale } = useI18n();
  const mobile = useIsMobile();
  const catalog = useCatalog();
  const { records } = useInstalled();
  const { sub, params } = parseRoute(route);
  const main = useRef<HTMLElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => { main.current?.scrollTo({ top: 0 }); }, [sub]);

  const updates = pendingUpdates(records, catalog.byName).size;
  const detail = /^\/p\/([a-z0-9_-]+)(?:\/(\d+\.\d+\.\d+))?$/i.exec(sub);
  const view = detail ? "detail" : sub.startsWith("/browse") ? "browse" : sub.startsWith("/installed") ? "installed" : "home";
  const filter = params.get("filter");

  const menus: Menu[] = [
    { label: t("store.title"), items: [
      { label: t("store.menu.refresh"), onClick: catalog.reload },
      "sep",
      { label: t("store.menu.back"), onClick: leavePackages },
    ] },
    { label: t("editor.menu.help"), items: [
      { label: t("editor.help.docs"), onClick: () => window.open(APP.typstDocs, "_blank", "noopener") },
      { label: t("store.menu.universe"), onClick: () => window.open("https://typst.app/universe", "_blank", "noopener") },
    ] },
  ];

  const nav = (
    <>
      <NavItem href={pkgHref()} icon={<Compass size={18} />} label={t("store.nav.discover")} active={view === "home"} />
      <NavItem href={pkgHref("/browse")} icon={<LayoutGrid size={18} />} label={t("store.nav.browse")} active={view === "browse" && !params.get("cat")} />
      <NavItem href={pkgHref("/installed")} icon={<HardDrive size={18} />} label={t("store.nav.installed")} active={view === "installed" && filter !== "updates"} />
      <NavItem href={pkgHref("/installed", { filter: "updates" })} icon={<ArrowUpCircle size={18} />} label={t("store.nav.updates")} count={updates} active={view === "installed" && filter === "updates"} />
    </>
  );

  const status = (
    <div className="space-y-1 px-3 text-xs text-muted">
      {catalog.refreshing
        ? <p className="flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" />{t("store.catalog.refreshing")}</p>
        : catalog.fetchedAt > 0 && <p>{t("store.catalog.updated", { when: formatAgo(catalog.fetchedAt, locale) })}</p>}
      <button className="inline-flex items-center gap-1 text-accent hover:underline disabled:opacity-50" disabled={catalog.refreshing} onClick={catalog.reload}><RefreshCw size={11} />{t("store.catalog.refresh")}</button>
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <TopBar compact={mobile} menus={menus}
        leading={<BrandNavigation mode="back" label={t("store.menu.back")} onClick={leavePackages} />}
        center={<>{t("app.name")} <span className="mx-1">›</span> <span className="text-fg">{t("store.title")}</span></>}
        right={<Badge>{t("app.unofficial")}</Badge>} />
      {mobile && <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-surface px-2 py-1.5" aria-label={t("store.title")}>{nav}</nav>}
      <div className="flex min-h-0 flex-1">
        <AppRail current="packages" onSettings={() => setSettingsOpen(true)} />
        {!mobile && (
          <aside className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface p-3" aria-label={t("store.title")}>
            {nav}
            <div className="mt-auto pt-4">{status}</div>
          </aside>
        )}
        <main ref={main} className="min-w-0 flex-1 overflow-y-auto">
          <div className={`mx-auto max-w-6xl ${mobile ? "px-4 py-4" : "px-8 py-6"}`}>
            {catalog.refreshError && catalog.entries.length > 0 && (
              <div className="mb-4"><Notice>{catalog.refreshError === "offline" ? t("store.catalog.offline") : t("store.catalog.failed")}</Notice></div>
            )}
            {view === "home" && <Gate catalog={catalog}><Home catalog={catalog} /></Gate>}
            {view === "browse" && <Gate catalog={catalog}><Browse catalog={catalog} params={params} /></Gate>}
            {view === "installed" && <Installed catalog={catalog} params={params} />}
            {view === "detail" && detail && <Detail catalog={catalog} name={detail[1]} version={detail[2]} />}
            {mobile && <div className="mt-8 border-t border-line pt-3">{status}</div>}
          </div>
        </main>
      </div>
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
