import { useEffect, useMemo, useState } from "react";
import { Loader2, Pin, PinOff, Sparkles, User } from "lucide-react";
import { useI18n } from "../i18n";
import { Button } from "../components/ui";
import { useAiOwner } from "../ai/lock";
import { diffManifests } from "./diff";
import { formatAgo } from "./format";
import { layoutGraph, type GraphRow } from "./graph";
import { useTimeline } from "./store";
import type { SnapNode } from "./types";

const LANE_W = 14, NODE_Y = 19;
const LANE_COLORS = ["var(--accent)", "#d97706", "#059669", "#7c3aed", "#db2777", "#0891b2"];
const laneX = (i: number) => i * LANE_W + LANE_W / 2;
const color = (i: number) => LANE_COLORS[i % LANE_COLORS.length];

/** The drawing next to a row: lines of the lanes, the node, and a ring when the project is at this snapshot. */
function Lanes({ row, width, head }: { row: GraphRow; width: number; head: boolean }) {
  const x = laneX(row.lane);
  const fill = row.node.author === "ai" ? "var(--accent)" : row.node.author === "system" ? "var(--line)" : "var(--muted)";
  return (
    <div className="relative shrink-0 self-stretch" style={{ width: width * LANE_W + 2 }} aria-hidden>
      <svg className="absolute inset-0 h-full w-full overflow-visible" fill="none" strokeWidth={2} strokeLinecap="round">
        {row.through.map((l) => <line key={l} x1={laneX(l)} x2={laneX(l)} y1={0} y2="100%" stroke={color(l)} opacity={0.55} />)}
        {row.joins.map((l) => <path key={l} d={`M ${laneX(l)} 0 C ${laneX(l)} 10, ${x} 8, ${x} ${NODE_Y}`} stroke={color(l)} opacity={0.55} />)}
        {row.up && <line x1={x} x2={x} y1={0} y2={NODE_Y} stroke={color(row.lane)} opacity={0.55} />}
        {row.down && <line x1={x} x2={x} y1={NODE_Y} y2="100%" stroke={color(row.lane)} opacity={0.55} />}
        {head && <circle cx={x} cy={NODE_Y} r={8} stroke="var(--accent)" />}
        <circle cx={x} cy={NODE_Y} r={4.5} fill={fill} stroke="var(--surface)" strokeWidth={1.5} />
      </svg>
    </div>
  );
}

export function TimelinePanel() {
  const { t, locale } = useI18n();
  const { state, timeline } = useTimeline();
  const owner = useAiOwner();
  const [selected, setSelected] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);

  const graph = useMemo(() => layoutGraph(state.nodes), [state.nodes]);
  const byId = useMemo(() => new Map(state.nodes.map((n) => [n.id, n])), [state.nodes]);
  const blocked = owner !== null || state.busy;

  const title = (n: SnapNode) => n.name || t(`timeline.kind.${n.kind}`, { path: n.detail });
  const ended = (n: SnapNode) => (n.kind === "ai" && n.detail && n.detail in { aborted: 1, limit: 1, error: 1, gave_up: 1, review: 1 } ? t(`timeline.ended.${n.detail as "aborted" | "review" | "limit" | "error" | "gave_up"}`) : "");

  const go = async (id: string) => {
    if (!timeline) return;
    setMessage(null);
    try { await timeline.restore(id); setMessage({ ok: true, text: t("timeline.restored") }); }
    catch (e) { setMessage({ ok: false, text: t("timeline.failed", { message: e instanceof Error ? e.message : String(e) }) }); }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-3">
        <h2 className="text-sm font-semibold">{t("timeline.title")}</h2>
        <span className="flex items-center gap-1.5 text-xs text-muted">{state.busy && <Loader2 size={12} className="animate-spin" />}{state.loaded && t("timeline.count", { count: state.nodes.length })}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!state.loaded && <p className="p-3 text-sm text-muted">{t("timeline.loading")}</p>}
        {state.dirty && state.loaded && <p className="border-b border-line bg-sunken/60 px-3 py-2 text-xs text-muted">{t("timeline.dirty")}</p>}
        {message && <p role={message.ok ? "status" : "alert"} className={`border-b border-line px-3 py-2 text-xs ${message.ok ? "text-muted" : "text-danger"}`}>{message.text}</p>}
        {graph.rows.map((row) => {
          const n = row.node, head = n.id === state.headId, open = selected === n.id;
          const parent = n.parentId ? byId.get(n.parentId) : undefined;
          const note = ended(n);
          return (
            <div key={n.id} className={`flex border-b border-line/60 pl-2 ${head ? "bg-accent/5" : ""}`}>
              <Lanes row={row} width={graph.lanes} head={head} />
              <div className="min-w-0 flex-1 py-1.5 pr-2">
                <button onClick={() => setSelected(open ? null : n.id)} aria-expanded={open} className="block w-full rounded px-1.5 py-0.5 text-left hover:bg-sunken">
                  <span className="flex items-center gap-1.5">
                    {n.author === "ai" ? <Sparkles size={12} className="shrink-0 text-accent" aria-label={t("timeline.aiHint")} /> : <User size={12} className="shrink-0 text-muted" aria-label={t("timeline.youHint")} />}
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{title(n)}</span>
                    {n.pinned && <Pin size={11} className="shrink-0 text-muted" />}
                    <span className="shrink-0 text-[11px] text-muted">{formatAgo(n.at, now, locale)}</span>
                  </span>
                  {n.summary && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{n.summary}</span>}
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                    {n.stats.files > 0 && <span>{n.stats.files === 1 ? t("timeline.file") : t("timeline.files", { count: n.stats.files })}</span>}
                    {(n.stats.added > 0 || n.stats.removed > 0) && <span><span className="text-emerald-600">+{n.stats.added}</span> <span className="text-danger">−{n.stats.removed}</span></span>}
                    {note && <span>{note}</span>}
                    {head && <span className="rounded-full border border-accent/50 px-1.5 text-accent">{t("timeline.here")}</span>}
                  </span>
                </button>
                {open && (
                  <div className="mt-1.5 space-y-2 px-1.5 text-xs">
                    <Changes node={n} parent={parent} />
                    {renaming === n.id ? (
                      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void timeline?.rename(n.id, draft); setRenaming(null); }}>
                        <input autoFocus value={draft} maxLength={80} placeholder={t("timeline.namePlaceholder")} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null); }}
                          className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1" />
                        <Button type="submit" variant="primary">{t("timeline.save")}</Button>
                      </form>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        <Button variant="primary" disabled={head || blocked} title={blocked && !head ? t("timeline.waitAi") : undefined} onClick={() => void go(n.id)}>{t("timeline.restore")}</Button>
                        <Button onClick={() => void timeline?.setPinned(n.id, !n.pinned)}>{n.pinned ? <PinOff size={13} /> : <Pin size={13} />}{n.pinned ? t("timeline.unpin") : t("timeline.pin")}</Button>
                        <Button onClick={() => { setDraft(n.name); setRenaming(n.id); }}>{t("timeline.rename")}</Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The files a snapshot changed compared with the one it grew from. */
function Changes({ node, parent }: { node: SnapNode; parent: SnapNode | undefined }) {
  const { t } = useI18n();
  const d = useMemo(() => diffManifests(parent?.manifest ?? null, node.manifest), [node, parent]);
  const rows = [...d.added.map((p) => ["A", p, "text-emerald-600", "added"] as const), ...d.modified.map((p) => ["M", p, "text-amber-600", "modified"] as const), ...d.deleted.map((p) => ["D", p, "text-danger", "deleted"] as const)];
  if (!rows.length) return null;
  return (
    <ul className="space-y-0.5 font-mono">
      {rows.slice(0, 12).map(([letter, path, cls, word]) => (
        <li key={letter + path} className="flex gap-2" title={t(`timeline.${word}`)}><span className={`w-3 shrink-0 ${cls}`}>{letter}</span><span className="min-w-0 truncate">{path}</span></li>
      ))}
      {rows.length > 12 && <li className="text-muted">{t("timeline.more", { count: rows.length - 12 })}</li>}
    </ul>
  );
}
