import { useState, type CSSProperties, type ReactNode } from "react";
import { Check, Copy, Layers, Loader2, Package, WifiOff } from "lucide-react";
import { useI18n } from "../../i18n";
import { thumbnailUrl, type CatalogEntry } from "../../packages/catalog";
import { dismissTask, installPackage, useInstalled, useOnline, useTask } from "../../packages/manager";
import { formatAgo } from "../../packages/meta";
import { specKey } from "../../packages/store";
import { Button } from "../ui";
import { CreateProjectButton } from "./CreateProject";
import { pkgHref } from "../../pages/packages/routes";

/* -------------------------------- icon -------------------------------- */
/** Package artwork: the template thumbnail when there is one, otherwise a tile coloured from the name. */
export function PackageIcon({ entry, size = 48 }: { entry: Pick<CatalogEntry, "name" | "version" | "thumbnail" | "kind">; size?: number }) {
  const [failed, setFailed] = useState(false);
  const thumb = thumbnailUrl(entry);
  const box = { width: size, height: size } as CSSProperties;
  // Thumbnails and plain tiles share one square box, so cards line up whichever kind a package has. Large boxes get rounder corners
  // and a proportionally smaller glyph, so a bare tile does not look heavy next to a thumbnail.
  const corners = size >= 72 ? "rounded-xl" : "rounded-lg";
  if (thumb && !failed) {
    return <img src={thumb} alt="" loading="lazy" onError={() => setFailed(true)} style={box} className={`shrink-0 border border-line bg-white object-cover object-top ${corners}`} />;
  }
  const Icon = entry.kind === "template" ? Layers : Package;
  return (
    <span aria-hidden="true" style={box} className={`pkg-tile flex shrink-0 items-center justify-center ${corners}`}>
      <Icon size={Math.round(size * (size >= 96 ? 0.38 : 0.44))} strokeWidth={1.5} />
    </span>
  );
}

/* -------------------------------- install button -------------------------------- */
export function InstallButton({ name, version, size = "md", className = "", secondary = false }: { name: string; version: string; size?: "sm" | "md"; className?: string; /** Quieter style, for when another primary action sits beside it (templates). */ secondary?: boolean }) {
  const { t } = useI18n();
  const spec = { namespace: "preview", name, version };
  const { index } = useInstalled();
  const online = useOnline();
  const task = useTask(spec);
  const rec = index.get(specKey(spec));
  const pad = size === "sm" ? "!px-3 !py-1.5" : "";

  if (task?.phase === "downloading") {
    const pct = task.total ? Math.floor((task.received / task.total) * 100) : null;
    return <Button disabled className={`${pad} ${className}`} aria-live="polite"><Loader2 size={15} className="animate-spin" />{pct === null ? t("store.action.installing") : `${pct}%`}</Button>;
  }
  if (rec?.origin === "manual") {
    return <span className={`inline-flex items-center gap-1.5 px-1 text-sm font-medium text-accent ${className}`}><Check size={16} />{t("store.action.installed")}</span>;
  }
  if (task?.phase === "error") {
    return <Button variant="secondary" title={task.error} className={`${pad} ${className}`} onClick={() => { dismissTask(spec); void installPackage(spec).catch(() => undefined); }}>{t("store.action.retry")}</Button>;
  }
  // A cached package is already on this device: keeping it works offline too.
  if (!rec && !online) return <Button disabled title={t("store.offlineHint")} className={`${pad} ${className}`}><WifiOff size={15} />{t("store.action.offline")}</Button>;
  return <Button variant={secondary ? "secondary" : "primary"} title={secondary ? t("store.action.installOfflineHint") : undefined} className={`${pad} ${className}`} onClick={() => void installPackage(spec).catch(() => undefined)}>{t("store.action.install")}</Button>;
}

/* -------------------------------- cards -------------------------------- */
const card = "relative rounded-xl border border-line bg-surface transition-colors hover:border-accent focus-within:border-accent";
const stretched = "after:absolute after:inset-0 after:content-[''] focus-visible:outline-none";

/** Row card: icon, name, summary and the install control. */
export function PackageCard({ entry }: { entry: CatalogEntry }) {
  const { locale } = useI18n();
  return (
    <article className={`${card} flex items-start gap-3.5 p-3.5`}>
      <PackageIcon entry={entry} size={72} />
      <div className="min-w-0 flex-1">
        <h3 className="flex items-baseline gap-2">
          <a href={pkgHref(`/p/${entry.name}`)} className={`truncate text-[15px] font-semibold ${stretched}`}>{entry.name}</a>
          <span className="shrink-0 text-xs text-muted">{entry.version}</span>
        </h3>
        <p className="mt-0.5 line-clamp-2 min-h-[2.5rem] text-sm leading-5 text-muted">{entry.description}</p>
        <div className="relative z-10 mt-2 flex items-center justify-between gap-2">
          <span className="truncate text-xs text-muted">{formatAgo(entry.updatedAt, locale)}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <InstallButton name={entry.name} version={entry.version} size="sm" secondary={!!entry.template} />
            {entry.template && <CreateProjectButton entry={entry} size="sm" />}
          </span>
        </div>
      </div>
    </article>
  );
}

/** Template card: the first page as a thumbnail, like a shelf of document covers. */
export function TemplateCard({ entry }: { entry: CatalogEntry }) {
  const { t } = useI18n();
  const { index } = useInstalled();
  const have = index.get(specKey({ namespace: "preview", name: entry.name, version: entry.version }))?.origin === "manual";
  return (
    <article className={`${card} overflow-hidden`}>
      <div className="aspect-[4/3] overflow-hidden border-b border-line bg-sunken">
        <TemplateThumb entry={entry} />
      </div>
      <div className="p-3">
        <h3 className="flex items-center gap-1.5">
          <a href={pkgHref(`/p/${entry.name}`)} className={`truncate text-sm font-semibold ${stretched}`}>{entry.name}</a>
          {have && <Check size={14} className="shrink-0 text-accent" aria-label={t("store.action.installed")} />}
        </h3>
        <p className="mt-0.5 line-clamp-2 text-xs leading-4 text-muted">{entry.description}</p>
        {!have && <div className="relative z-10 mt-2.5"><InstallButton name={entry.name} version={entry.version} size="sm" secondary /></div>}
      </div>
    </article>
  );
}

function TemplateThumb({ entry }: { entry: CatalogEntry }) {
  const [failed, setFailed] = useState(false);
  const thumb = thumbnailUrl(entry);
  if (!thumb || failed) {
    return <div className="pkg-tile flex h-full items-center justify-center"><Layers size={36} strokeWidth={1.4} /></div>;
  }
  return <img src={thumb} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full bg-white object-cover object-top" />;
}

/* -------------------------------- layout bits -------------------------------- */
export function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-9">
      <div className="mb-3 flex items-end justify-between gap-4 border-b border-line pb-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{title}</h2>
          {hint && <p className="text-sm text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn"; children: ReactNode }) {
  return <div role="status" className={`rounded-lg border px-3.5 py-2.5 text-sm ${tone === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-line bg-sunken text-muted"}`}>{children}</div>;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-sunken ${className}`} />;
}

export const gridCls = "grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,19rem),1fr))]";
export const shelfCls = "grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,12.5rem),1fr))]";

export function CopyButton({ text, label, copiedLabel, className = "" }: { text: string; label: string; copiedLabel: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button variant="secondary" className={className} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setDone(true); window.setTimeout(() => setDone(false), 1600); } catch { /* clipboard blocked */ }
    }}>
      {done ? <Check size={15} /> : <Copy size={15} />}{done ? copiedLabel : label}
    </Button>
  );
}
