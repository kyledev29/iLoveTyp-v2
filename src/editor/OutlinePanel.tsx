import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { useI18n } from "../i18n";
import { IconBtn, PanelShell } from "./panels";

interface Heading { key: string; level: number; title: string; line: number; parent: number; hasChildren: boolean }

export function parseHeadings(text: string): Heading[] {
  const out: Heading[] = [];
  const seen = new Map<string, number>();
  const stack: number[] = []; // indexes of the open ancestors
  let fence = false;
  text.split("\n").forEach((l, i) => {
    if (l.trimStart().startsWith("```")) fence = !fence;
    const m = !fence && /^(={1,6})\s+(.+?)\s*$/.exec(l);
    if (!m) return;
    const level = m[1].length;
    while (stack.length && out[stack[stack.length - 1]].level >= level) stack.pop();
    const id = `${level}:${m[2]}`;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    const parent = stack.length ? stack[stack.length - 1] : -1;
    if (parent >= 0) out[parent].hasChildren = true;
    stack.push(out.length);
    out.push({ key: `${id}#${n}`, level, title: m[2], line: i + 1, parent, hasChildren: false });
  });
  return out;
}

/** Remembers, per file, which headings the user collapsed. Lives for the whole editor session. */
export type OutlineMemory = Map<string, Set<string>>;

export function OutlinePanel({ file, text, cursorLine, memory, onJump }: {
  file: string; text: string; cursorLine: number; memory: OutlineMemory; onJump: (line: number) => void;
}) {
  const { t } = useI18n();
  const items = useMemo(() => parseHeadings(text), [text]);
  const [, bump] = useState(0);

  // First time this file's outline is shown in the session: open the path to the cursor, collapse the rest.
  // After that the user's choices are kept as they are, even when the cursor moves.
  if (!memory.has(file)) {
    let current = -1;
    items.forEach((h, i) => { if (h.line <= cursorLine) current = i; });
    const open = new Set<number>();
    for (let i = current; i >= 0; i = items[i].parent) open.add(i);
    memory.set(file, new Set(items.filter((h, i) => h.hasChildren && !open.has(i)).map((h) => h.key)));
  }
  const collapsed = memory.get(file)!;

  const toggle = (key: string) => { collapsed.has(key) ? collapsed.delete(key) : collapsed.add(key); bump((n) => n + 1); };
  const setAll = (collapse: boolean) => {
    collapsed.clear();
    if (collapse) items.forEach((h) => h.hasChildren && collapsed.add(h.key));
    bump((n) => n + 1);
  };
  const hidden = (i: number) => { for (let p = items[i].parent; p >= 0; p = items[p].parent) if (collapsed.has(items[p].key)) return true; return false; };

  return (
    <PanelShell title={t("editor.panels.outline")} actions={<>
      <IconBtn label={t("editor.outline.expandAll")} onClick={() => setAll(false)}><ChevronsUpDown size={16} /></IconBtn>
      <IconBtn label={t("editor.outline.collapseAll")} onClick={() => setAll(true)}><ChevronsDownUp size={16} /></IconBtn>
    </>}>
      {items.length === 0 && <p className="p-3 text-sm text-muted">{t("editor.outline.empty")}</p>}
      <div role="tree" aria-label={t("editor.panels.outline")}>
        {items.map((h, i) => hidden(i) ? null : (
          <div key={h.key} role="treeitem" aria-level={h.level} aria-expanded={h.hasChildren ? !collapsed.has(h.key) : undefined}
            style={{ paddingLeft: 6 + (h.level - 1) * 14 }} className="flex items-center hover:bg-sunken">
            {h.hasChildren ? (
              <button aria-label={collapsed.has(h.key) ? t("editor.outline.expand") : t("editor.outline.collapse")} onClick={() => toggle(h.key)} className="rounded p-1 text-muted hover:text-fg">
                {collapsed.has(h.key) ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </button>
            ) : <span className="w-6" />}
            <button onClick={() => onJump(h.line)} className="min-w-0 flex-1 truncate py-1.5 pr-3 text-left text-sm">{h.title}</button>
          </div>
        ))}
      </div>
    </PanelShell>
  );
}
