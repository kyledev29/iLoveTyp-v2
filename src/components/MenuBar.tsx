import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Menu as MenuIcon } from "lucide-react";

export type GroupItem =
  /** A group of items: a fly-out on desktop, an inline accordion in the mobile menu. `hint` shows the current value. */
  | { label: string; hint?: string; items: MenuItem[] }
  /** A fly-out (accordion on mobile) holding anything, such as the table-size grid. `done` closes the whole menu. */
  | { label: string; hint?: string; panel: (done: () => void) => ReactNode };
export type MenuItem =
  | "sep"
  | { label: string; shortcut?: string; checked?: boolean; disabled?: boolean; onClick: () => void }
  | GroupItem;
export interface Menu { label: string; items: MenuItem[] }

function SubMenu({ item, onPick, inline }: { item: GroupItem; onPick: () => void; inline?: boolean }) {
  const content = (inl?: boolean) => ("items" in item ? <MenuList items={item.items} onPick={onPick} inline={inl} /> : item.panel(onPick));
  const [open, setOpen] = useState(false);
  const btn = (
    <button
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={() => setOpen(inline ? !open : true)}
      className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-sunken ${open ? "bg-sunken" : ""}`}
    >
      <span className="w-4 shrink-0" />
      <span className="flex-1 whitespace-nowrap">{item.label}</span>
      {item.hint && <span className="pl-4 text-xs text-muted">{item.hint}</span>}
      <ChevronRight size={14} className={`shrink-0 text-muted ${inline && open ? "rotate-90" : ""}`} />
    </button>
  );
  if (inline) {
    return (
      <>
        {btn}
        {open && <div role="menu" className="bg-sunken/50 pl-4">{content(true)}</div>}
      </>
    );
  }
  return (
    <div className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {btn}
      {open && (
        <div role="menu" className="absolute left-full top-0 z-50 -mt-1 min-w-48 rounded-md border border-line bg-surface py-1 shadow-lg">
          {content()}
        </div>
      )}
    </div>
  );
}

export function MenuList({ items, onPick, inline }: { items: MenuItem[]; onPick: () => void; inline?: boolean }) {
  return (
    <>
      {items.map((it, j) =>
        it === "sep" ? (
          <div key={j} className="my-1 border-t border-line" role="separator" />
        ) : "items" in it || "panel" in it ? (
          <SubMenu key={j} item={it} onPick={onPick} inline={inline} />
        ) : (
          <button
            key={j}
            role="menuitem"
            disabled={it.disabled}
            onClick={() => { onPick(); it.onClick(); }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-sunken disabled:pointer-events-none disabled:opacity-40"
          >
            <span className="w-4 shrink-0">{it.checked && <Check size={14} />}</span>
            <span className="flex-1 whitespace-nowrap">{it.label}</span>
            {it.shortcut && <span className="pl-4 text-xs text-muted">{it.shortcut}</span>}
          </button>
        ),
      )}
    </>
  );
}

const panelCls = "absolute top-full z-40 mt-1 min-w-56 max-w-[calc(100vw-1rem)] rounded-md border border-line bg-surface py-1 shadow-lg";

export function useDismiss(open: boolean, close: () => void, root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("mousedown", down);
    addEventListener("keydown", key);
    return () => { removeEventListener("mousedown", down); removeEventListener("keydown", key); };
  }, [open, close, root]);
}

export function MenuBar({ menus }: { menus: Menu[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(open !== null, () => setOpen(null), root);

  return (
    <div ref={root} className="flex items-center text-sm" role="menubar">
      {menus.map((m, i) => (
        <div key={m.label} className="relative">
          <button
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? null : i)}
            onMouseEnter={() => open !== null && setOpen(i)}
            className={`rounded px-2.5 py-1.5 font-medium ${open === i ? "bg-sunken text-fg" : "text-muted hover:text-fg"}`}
          >
            {m.label}
          </button>
          {open === i && (
            <div role="menu" className={`${panelCls} left-0`}>
              <MenuList items={m.items} onPick={() => setOpen(null)} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** All menus of the Menu Bar folded into one hamburger button, for narrow screens. */
export function MobileMenu({ menus, label }: { menus: Menu[]; label: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), root);
  return (
    <div ref={root} className="relative">
      <button aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        className={`flex size-9 items-center justify-center rounded ${open ? "bg-sunken text-fg" : "text-muted hover:text-fg"}`}><MenuIcon size={20} /></button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-40 mt-1 max-h-[75dvh] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-lg">
          {menus.map((m, i) => (
            <div key={m.label} role="group" aria-label={m.label}>
              {i > 0 && <div className="my-1 border-t border-line" />}
              <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">{m.label}</div>
              <MenuList items={m.items} onPick={() => setOpen(false)} inline />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A button with a drop-down; the panel opens towards the screen edge so it never overflows. */
export function DropdownButton({
  label, icon, items, onMain, mainLabel, primary, compact,
}: { label: string; icon?: ReactNode; items: MenuItem[]; onMain?: () => void; mainLabel?: string; primary?: boolean; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), root);
  const tone = primary ? "bg-accent text-accent-fg hover:brightness-110" : "border border-line bg-surface hover:bg-sunken";
  return (
    <div ref={root} className="relative inline-flex">
      {onMain && (
        <button onClick={onMain} aria-label={mainLabel ?? label} title={mainLabel ?? label}
          className={`inline-flex items-center gap-1.5 rounded-l-md px-2.5 py-1.5 text-sm font-medium ${tone}`}>
          {icon}{!compact && <span className="hidden md:inline">{label}</span>}
        </button>
      )}
      <button onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={label}
        className={`inline-flex items-center gap-1.5 px-2 py-1.5 text-sm font-medium ${onMain ? "rounded-r-md border-l border-white/20" : "rounded-md px-2.5"} ${tone}`}>
        {!onMain && <>{icon}{!compact && <span>{label}</span>}</>}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div role="menu" className={`${panelCls} right-0`}>
          <MenuList items={items} onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** Right-click menu at a fixed position, clamped to the viewport. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.max(4, Math.min(x, innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, innerHeight - r.height - 4)) });
  }, [x, y]);
  useDismiss(true, onClose, ref);
  useEffect(() => {
    addEventListener("blur", onClose); addEventListener("resize", onClose); addEventListener("scroll", onClose, true);
    return () => { removeEventListener("blur", onClose); removeEventListener("resize", onClose); removeEventListener("scroll", onClose, true); };
  }, [onClose]);
  return (
    <div ref={ref} role="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 min-w-48 rounded-md border border-line bg-surface py-1 shadow-lg">
      <MenuList items={items} onPick={onClose} />
    </div>
  );
}
