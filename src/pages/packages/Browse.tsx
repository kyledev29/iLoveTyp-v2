import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { useI18n } from "../../i18n";
import { searchEntries, type CatalogState } from "../../packages/catalog";
import { categoryLabel, categoryMeta, rank } from "../../packages/meta";
import { Button, Segmented } from "../../components/ui";
import { gridCls, PackageCard, Skeleton } from "../../components/store/parts";
import { pkgPath, replaceRoute } from "./routes";

type Kind = "all" | "package" | "template";
type Sort = "recommended" | "recent" | "name";
const PAGE = 48;
const selectCls = "rounded-md border border-line bg-surface px-3 py-2 text-sm";

export default function Browse({ catalog, params }: { catalog: CatalogState; params: URLSearchParams }) {
  const { t } = useI18n();
  const kind = (["package", "template"].includes(params.get("kind") ?? "") ? params.get("kind") : "all") as Kind;
  const cat = params.get("cat") ?? "";
  const disc = params.get("disc") ?? "";
  const urlQ = params.get("q") ?? "";
  const sort = (["recent", "name"].includes(params.get("sort") ?? "") ? params.get("sort") : "recommended") as Sort;

  const [input, setInput] = useState(urlQ);
  const pushed = useRef(urlQ);
  const [shown, setShown] = useState(PAGE);
  const q = urlQ.trim();

  const go = (patch: Record<string, string | undefined>) =>
    replaceRoute(pkgPath("/browse", { q: urlQ, kind: kind === "all" ? undefined : kind, cat, disc, sort: sort === "recommended" ? undefined : sort, ...patch }));

  // Typing updates the URL after a short pause; a change of the URL from elsewhere (back button) updates the box.
  useEffect(() => {
    if (input === pushed.current) return;
    const id = window.setTimeout(() => { pushed.current = input; go({ q: input.trim() || undefined }); }, 220);
    return () => window.clearTimeout(id);
  });
  useEffect(() => { if (urlQ !== pushed.current) { pushed.current = urlQ; setInput(urlQ); } }, [urlQ]);
  useEffect(() => setShown(PAGE), [kind, cat, disc, q, sort]);

  const { entries } = catalog;
  const byKind = useMemo(() => (kind === "all" ? entries : entries.filter((e) => e.kind === kind)), [entries, kind]);
  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of byKind) for (const c of e.categories) m.set(c, (m.get(c) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [byKind]);
  const results = useMemo(() => {
    let list = byKind;
    if (cat) list = list.filter((e) => e.categories.includes(cat));
    if (disc) list = list.filter((e) => e.disciplines.includes(disc));
    if (q) list = searchEntries(list, q);
    if (sort === "recent") return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
    if (sort === "name") return [...list].sort((a, b) => a.name.localeCompare(b.name));
    return q ? list : rank(list);
  }, [byKind, cat, disc, q, sort]);

  const meta = cat ? categoryMeta(cat) : null;
  const title = meta ? meta.label : kind === "template" ? t("store.browse.templates") : t("store.browse.title");
  const filtered = !!(cat || disc || q || kind !== "all");

  const filters = (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Segmented<Kind> label={t("store.browse.kind")} value={kind} onChange={(v) => go({ kind: v === "all" ? undefined : v })}
        options={[{ value: "all", label: t("store.browse.kinds.all") }, { value: "package", label: t("store.browse.kinds.package") }, { value: "template", label: t("store.browse.kinds.template") }]} />
      <select aria-label={t("store.browse.category")} className={selectCls} value={cat} onChange={(e) => go({ cat: e.target.value || undefined })}>
        <option value="">{t("store.browse.allCategories")}</option>
        {categories.map(([id, n]) => <option key={id} value={id}>{`${categoryLabel(id)} (${n})`}</option>)}
      </select>
      <select aria-label={t("store.browse.sort")} className={selectCls} value={sort} onChange={(e) => go({ sort: e.target.value === "recommended" ? undefined : e.target.value })}>
        <option value="recommended">{q ? t("store.browse.sorts.relevance") : t("store.browse.sorts.recommended")}</option>
        <option value="recent">{t("store.browse.sorts.recent")}</option>
        <option value="name">{t("store.browse.sorts.name")}</option>
      </select>
    </div>
  );

  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {meta?.blurb && <p className="mt-0.5 text-sm text-muted">{meta.blurb}</p>}

      <div className="relative mt-4">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
        <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("store.search.placeholder", { count: entries.length })} aria-label={t("store.search.label")}
          className="w-full rounded-lg border border-line bg-surface py-2.5 pl-10 pr-3 text-sm placeholder:text-muted" />
      </div>
      {filters}

        <div className="mt-4 flex min-h-8 flex-wrap items-center gap-2 text-sm text-muted" aria-live="polite">
          <span>{t("store.browse.results", { count: results.length })}</span>
          {cat && <button className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-0.5 text-fg hover:bg-sunken" onClick={() => go({ cat: undefined })}>{categoryLabel(cat)}<X size={13} /></button>}
          {disc && <button className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-0.5 text-fg hover:bg-sunken" onClick={() => go({ disc: undefined })}>{categoryLabel(disc)}<X size={13} /></button>}
          {filtered && <button className="text-accent hover:underline" onClick={() => { setInput(""); replaceRoute(pkgPath("/browse")); }}>{t("store.browse.clear")}</button>}
        </div>

        {catalog.status === "loading" && !entries.length ? (
          <div className={`mt-2 ${gridCls}`}>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-32" />)}</div>
        ) : results.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-line px-6 py-12 text-center">
            <p className="font-medium">{t("store.browse.empty")}</p>
            <p className="mt-1 text-sm text-muted">{t("store.browse.emptyHint")}</p>
          </div>
        ) : (
          <>
            <div className={`mt-2 ${gridCls}`}>{results.slice(0, shown).map((e) => <PackageCard key={e.name} entry={e} />)}</div>
            {shown < results.length && (
              <div className="mt-6 text-center"><Button onClick={() => setShown((n) => n + PAGE)}>{t("store.browse.showMore", { count: results.length - shown })}</Button></div>
            )}
          </>
        )}
    </div>
  );
}
