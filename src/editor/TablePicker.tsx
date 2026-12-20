import { useState } from "react";
import { useI18n } from "../i18n";

const GRID_COLS = 10, GRID_ROWS = 8;

/**
 * The "table area": hover a grid to choose the size (like a word processor), click to insert. Below it, exact numbers for
 * anything larger and the header-row switch. Used by Insert → Table and by the toolbar's Table button.
 */
export function TablePicker({ onPick }: { onPick: (rows: number, cols: number, header: boolean) => void }) {
  const { t } = useI18n();
  const [hover, setHover] = useState<[number, number]>([0, 0]);
  const [header, setHeader] = useState(true);
  const [rows, setRows] = useState(3), [cols, setCols] = useState(3);
  const [hr, hc] = hover;
  const num = (v: string, max: number) => Math.max(1, Math.min(max, Math.floor(Number(v)) || 1));

  return (
    <div className="w-[15.5rem] p-3" onMouseLeave={() => setHover([0, 0])}>
      <div className="mb-2 h-5 text-sm font-medium tabular-nums" aria-live="polite">
        {hr ? t("editor.insert.tableSize", { rows: hr, cols: hc }) : t("editor.insert.tablePick")}
      </div>
      <div role="grid" aria-label={t("editor.insert.table")} className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${GRID_COLS}, minmax(0, 1fr))` }}>
        {Array.from({ length: GRID_ROWS * GRID_COLS }, (_, i) => {
          const r = Math.floor(i / GRID_COLS) + 1, c = (i % GRID_COLS) + 1;
          const on = r <= hr && c <= hc;
          return (
            <button key={i} type="button" role="gridcell" aria-label={t("editor.insert.tableSize", { rows: r, cols: c })}
              onMouseEnter={() => setHover([r, c])} onFocus={() => setHover([r, c])}
              onClick={() => onPick(r, c, header)}
              className={`aspect-square rounded-[3px] border ${on ? "border-accent bg-accent/25" : "border-line bg-bg hover:border-muted"}`} />
          );
        })}
      </div>
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} className="size-4 accent-[var(--accent)]" />
        {t("editor.insert.tableHeader")}
      </label>
      <form className="mt-3 flex items-end gap-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); onPick(rows, cols, header); }}>
        <label className="min-w-0 flex-1 text-xs text-muted">{t("editor.insert.tableRows")}
          <input type="number" min={1} max={100} value={rows} onChange={(e) => setRows(num(e.target.value, 100))} className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1 text-sm text-fg" />
        </label>
        <label className="min-w-0 flex-1 text-xs text-muted">{t("editor.insert.tableCols")}
          <input type="number" min={1} max={26} value={cols} onChange={(e) => setCols(num(e.target.value, 26))} className="mt-1 w-full rounded-md border border-line bg-bg px-2 py-1 text-sm text-fg" />
        </label>
        <button type="submit" className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg hover:brightness-110">{t("editor.insert.tableInsert")}</button>
      </form>
    </div>
  );
}
