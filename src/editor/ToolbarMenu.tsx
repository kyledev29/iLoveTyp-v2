import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useDismiss } from "../components/MenuBar";

/**
 * A toolbar button that opens a panel under itself. The panel is `fixed` (not absolute) because the mobile toolbar
 * scrolls sideways and would clip it; it is moved back inside the screen once its size is known.
 */
export function ToolbarMenu({ label, icon, disabled, children }: { label: string; icon: ReactNode; disabled?: boolean; children: (close: () => void) => ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setAt(null), []);
  useDismiss(!!at, close, root);

  const open = !!at;
  useLayoutEffect(() => {
    if (!open) return;
    const r = panel.current?.getBoundingClientRect(), b = btn.current?.getBoundingClientRect();
    if (!r || !b) return;
    const x = Math.max(4, Math.min(b.left, innerWidth - r.width - 4));
    const y = Math.max(4, Math.min(b.bottom + 4, innerHeight - r.height - 4));
    setAt((p) => (p && (p.x !== x || p.y !== y) ? { x, y } : p));
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    addEventListener("resize", close);
    return () => removeEventListener("resize", close);
  }, [open, close]);

  return (
    <div ref={root} className="relative shrink-0">
      <button ref={btn} type="button" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled}
        onClick={() => { const b = btn.current?.getBoundingClientRect(); setAt(open || !b ? null : { x: b.left, y: b.bottom + 4 }); }}
        className={`rounded p-1.5 hover:bg-sunken hover:text-fg disabled:opacity-40 ${open ? "bg-sunken text-fg" : "text-muted"}`}>
        {icon}
      </button>
      {at && (
        <div ref={panel} role="menu" style={{ left: at.x, top: at.y }} className="fixed z-40 min-w-48 rounded-md border border-line bg-surface py-1 shadow-lg">
          {children(close)}
        </div>
      )}
    </div>
  );
}
