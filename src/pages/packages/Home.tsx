import { useMemo, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { useI18n } from "../../i18n";
import { navigate } from "../../router";
import type { CatalogState } from "../../packages/catalog";
import { importLine } from "../../packages/manager";
import { categoryMeta, featuredOfTheDay, formatAgo, HOME_SECTIONS, rank } from "../../packages/meta";
import { CopyButton, gridCls, InstallButton, PackageCard, Section, shelfCls, TemplateCard } from "../../components/store/parts";
import { pkgHref, pkgPath } from "./routes";

export default function Home({ catalog }: { catalog: CatalogState }) {
  const { t, locale } = useI18n();
  const { entries, byName } = catalog;
  const [q, setQ] = useState("");

  const featured = useMemo(() => featuredOfTheDay(byName), [byName]);
  const recent = useMemo(() => entries.filter((e) => e.kind === "package").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6), [entries]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) for (const c of e.categories) m.set(c, (m.get(c) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [entries]);
  const sections = useMemo(() => HOME_SECTIONS.map((s) => ({
    ...s,
    items: rank(entries.filter((e) => e.kind === s.kind && e.categories.includes(s.category))).slice(0, s.kind === "template" ? 4 : 6),
  })).filter((s) => s.items.length >= 2), [entries]);

  return (
    <div>
      {featured && (
        <section className="pkg-hero overflow-hidden rounded-2xl p-6 md:p-9" aria-label={t("store.home.featured")}>
          <div className="grid gap-7 md:grid-cols-[1.15fr_1fr] md:items-center">
            <div className="min-w-0">
              <p className="text-sm opacity-75">{t("store.home.featured")}</p>
              <h1 className="mt-1.5 break-words text-4xl font-bold tracking-tight md:text-5xl">{featured.name}</h1>
              <p className="mt-2 max-w-md text-lg leading-snug opacity-90">{featured.description}</p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <InstallButton name={featured.name} version={featured.version} />
                <a href={pkgHref(`/p/${featured.name}`)} className="inline-flex items-center rounded-md border border-current/30 px-3.5 py-2 text-sm font-medium hover:bg-white/30 dark:hover:bg-white/10">{t("store.home.details")}</a>
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4 text-fg shadow-sm">
              <p className="mb-2 text-sm text-muted">{t("store.home.importHint")}</p>
              <code className="block overflow-x-auto whitespace-nowrap rounded-md bg-sunken px-3 py-2.5 font-mono text-[13px]">{importLine(featured)}</code>
              <CopyButton className="mt-3" text={importLine(featured)} label={t("store.action.copyImport")} copiedLabel={t("store.action.copied")} />
            </div>
          </div>
        </section>
      )}

      <form className="relative mt-6" role="search" onSubmit={(e) => { e.preventDefault(); navigate(pkgPath("/browse", { q: q.trim() })); }}>
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
        <input
          type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder={t("store.search.placeholder", { count: entries.length })} aria-label={t("store.search.label")}
          className="w-full rounded-xl border border-line bg-surface py-3.5 pl-11 pr-4 text-[15px] placeholder:text-muted"
        />
      </form>

      <div className="mt-4 flex flex-wrap gap-2" aria-label={t("store.home.categories")}>
        {counts.slice(0, 14).map(([id]) => {
          const m = categoryMeta(id);
          return (
            <a key={id} href={pkgHref("/browse", { cat: id })} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-sm hover:border-accent">
              <m.icon size={14} className="text-muted" />{m.label}
            </a>
          );
        })}
      </div>

      <Section title={t("store.home.recent")} hint={t("store.home.recentHint")} action={<a className="shrink-0 text-sm text-accent hover:underline" href={pkgHref("/browse", { sort: "recent" })}>{t("store.home.seeAll")}</a>}>
        <div className={gridCls}>{recent.map((e) => <PackageCard key={e.name} entry={e} />)}</div>
      </Section>

      {sections.map((s) => {
        const m = categoryMeta(s.category);
        const more = pkgHref("/browse", { cat: s.category, kind: s.kind });
        return (
          <Section key={s.category + s.kind} title={`${m.label}${s.kind === "template" ? ` ${t("store.kind.templatesSuffix")}` : ""}`} hint={m.blurb}
            action={<a className="shrink-0 text-sm text-accent hover:underline" href={more}>{t("store.home.seeAll")}</a>}>
            {s.kind === "template" ? (
              <div className={shelfCls}>
                {s.items.map((e) => <TemplateCard key={e.name} entry={e} />)}
                <a href={more} className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted hover:border-accent hover:text-fg">
                  <m.icon size={26} strokeWidth={1.5} />{t("store.home.exploreMore")}<ArrowRight size={15} />
                </a>
              </div>
            ) : (
              <div className={gridCls}>{s.items.map((e) => <PackageCard key={e.name} entry={e} />)}</div>
            )}
          </Section>
        );
      })}

      <Section title={t("store.home.categories")}>
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,13rem),1fr))]">
          {counts.map(([id, n]) => {
            const m = categoryMeta(id);
            return (
              <a key={id} href={pkgHref("/browse", { cat: id })} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3 hover:border-accent">
                <span className="pkg-tile flex size-10 shrink-0 items-center justify-center rounded-lg"><m.icon size={19} strokeWidth={1.7} /></span>
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{m.label}</span><span className="block text-xs text-muted">{t("store.home.count", { count: n })}</span></span>
              </a>
            );
          })}
        </div>
      </Section>
      <p className="mt-10 text-center text-xs text-muted">{t("store.home.updatedNote", { when: formatAgo(catalog.fetchedAt, locale) })}</p>
    </div>
  );
}
