import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Heading } from "lucide-react";
import { MenuList, useDismiss, type MenuItem } from "../components/MenuBar";
import { MAX_LEVEL } from "./heading";

interface Props {
  /** Heading level of the line under the cursor (0 = normal text). */
  level: number;
  disabled?: boolean;
  size: number;
  cycleLabel: string;
  menuLabel: string;
  normalLabel: string;
  levelLabel: (level: number) => string;
  onCycle: () => void;
  onPick: (level: number) => void;
}

/**
 * Toolbar control for headings: the main button steps through H1–H4 (see cycleTarget) and the arrow opens a
 * list with normal text and H1–H6. The list is positioned on screen so the scrolling mobile toolbar cannot clip it.
 */
export function HeadingControl({ level, disabled, size, cycleLabel, menuLabel, normalLabel, levelLabel, onCycle, onPick }: Props) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setAt(null), []);
  useDismiss(!!at, close, root);
  useEffect(() => {
    if (!at) return;
    addEventListener("resize", close); addEventListener("blur", close); addEventListener("scroll", close, true);
    return () => { removeEventListener("resize", close); removeEventListener("blur", close); removeEventListener("scroll", close, true); };
  }, [at, close]);

  const toggle = () => {
    if (at) return close();
    const r = root.current?.getBoundingClientRect();
    if (r) setAt({ left: Math.max(4, Math.min(r.left, innerWidth - 192 - 4)), top: r.bottom + 4 });
  };

  const items: MenuItem[] = [
    { label: normalLabel, checked: level === 0, onClick: () => onPick(0) },
    "sep",
    ...Array.from({ length: MAX_LEVEL }, (_, i): MenuItem => ({ label: levelLabel(i + 1), checked: level === i + 1, onClick: () => onPick(i + 1) })),
  ];
  const btn = "text-muted hover:bg-sunken hover:text-fg disabled:opacity-40";
  return (
    <div ref={root} className="relative inline-flex shrink-0 items-center">
      {/* mousedown is cancelled so the editor keeps its focus and selection while the button is used */}
      <button title={cycleLabel} aria-label={cycleLabel} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onCycle}
        className={`relative rounded-l p-1.5 ${btn} ${level ? "text-accent" : ""}`}>
        <Heading size={size} />
        {level > 0 && <span aria-hidden className="absolute bottom-0 right-0 text-[9px] font-bold leading-none">{level}</span>}
      </button>
      <button title={menuLabel} aria-label={menuLabel} aria-haspopup="menu" aria-expanded={!!at} disabled={disabled}
        onMouseDown={(e) => e.preventDefault()} onClick={toggle} className={`rounded-r py-1.5 pl-0 pr-0.5 ${btn}`}>
        <ChevronDown size={size - 4} />
      </button>
      {at && (
        <div role="menu" style={{ left: at.left, top: at.top }} onMouseDown={(e) => e.preventDefault()}
          className="fixed z-50 w-48 rounded-md border border-line bg-surface py-1 shadow-lg">
          <MenuList items={items} onPick={close} />
        </div>
      )}
    </div>
  );
}
