import type { ReactNode } from "react";
import { MenuBar, MobileMenu, type Menu } from "./MenuBar";
import { RAIL_WIDTH } from "./AppRail";
import { useI18n } from "../i18n";

/**
 * Application bar shown on every page except the setup wizard. Pages pass the menus that make sense for them.
 *
 * The centre sits in the middle of the bar and never moves when the left or right side changes width.
 *
 * `leading` (brand mark / back button) is rendered inside a fixed-width slot centered on the panel
 * rail's invisible vertical extension into the top bar — pass the same width as the rail below
 * (`RAIL_WIDTH`, the same on every page). This keeps the brand mark centered on that
 * intersection (the same spot as the "<" back button in the editor) and makes the menu bar start
 * at the rail border line instead of overlapping it.
 */
export function TopBar({ menus, leading, center, right, compact, railWidth = RAIL_WIDTH }: { menus: Menu[]; leading?: ReactNode; center?: ReactNode; right?: ReactNode; compact?: boolean; railWidth?: string }) {
  const { t } = useI18n();
  return (
    <header className={`grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center border-b border-line bg-surface ${leading ? "pr-2" : "px-2"} ${compact ? "gap-1" : "gap-2"}`}>
      <div className={`flex h-full min-w-0 items-center ${compact ? "gap-1" : "gap-2"}`}>
        {leading && <div className={`flex h-full shrink-0 items-center justify-center ${railWidth}`}>{leading}</div>}
        {compact ? <MobileMenu menus={menus} label={t("mobile.menu")} /> : <MenuBar menus={menus} />}
      </div>
      {/* The side columns are always equal, so this stays centred however wide the right-hand status gets. */}
      <div className={`min-w-0 truncate text-center text-sm text-muted ${compact ? "max-w-[45vw] px-1" : "max-w-[34vw] px-3"}`}>{center}</div>
      <div className={`flex min-w-0 shrink-0 items-center justify-end ${compact ? "gap-1" : "gap-2"}`}>{right}</div>
    </header>
  );
}
