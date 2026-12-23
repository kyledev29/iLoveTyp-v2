import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark" | "system";
export type ViewMode = "grid" | "list";
export type SortBy = "modified" | "created" | "name";
export type SortDir = "desc" | "asc";
export type LayoutMode = "auto" | "desktop" | "mobile";

export interface Settings {
  setupDone: boolean;
  // appearance
  theme: Theme;
  accent: string;
  invertPreview: boolean;
  // general
  locale: string;
  layoutMode: LayoutMode;
  // dashboard
  view: ViewMode;
  sortBy: SortBy;
  sortDir: SortDir;
  // editor
  fontSize: number;
  tabSize: number;
  wrap: boolean;
  lineNumbers: boolean;
  highlightLine: boolean;
  autoClose: boolean;
  autocomplete: boolean;
  showToolbar: boolean;
  /** Ids of the main-toolbar buttons the user switched off (see editor/toolbarConfig.ts). */
  toolbarHidden: string[];
  // preview
  defaultZoom: number;
  compileDelay: number;
  /** The timeline keeps at most this many snapshots per project, and at most this much data (MB). */
  timelineMaxSnapshots: number;
  timelineMaxMb: number;
}

export const DEFAULT_ACCENT = "#0e7c86";
export const defaults: Settings = {
  setupDone: false,
  theme: "system",
  accent: DEFAULT_ACCENT,
  invertPreview: false,
  locale: "en",
  layoutMode: "auto",
  view: "grid",
  sortBy: "modified",
  sortDir: "desc",
  fontSize: 14,
  tabSize: 2,
  wrap: true,
  lineNumbers: true,
  highlightLine: true,
  autoClose: true,
  autocomplete: true,
  showToolbar: true,
  toolbarHidden: ["strike", "quote", "rule"],
  defaultZoom: 1,
  compileDelay: 150,
  timelineMaxSnapshots: 100,
  timelineMaxMb: 200,
};

const KEY = "ilovetyp.settings.v1";

function load(): Settings {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return defaults;
  }
}

let state = load();
const listeners = new Set<() => void>();

/* ---------------- colour helpers ---------------- */
type RGB = [number, number, number];
const toRgb = (hex: string): RGB => {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] ?? DEFAULT_ACCENT.slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const toHex = (c: RGB) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lum = (c: RGB) => {
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
const contrast = (a: RGB, b: RGB) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** Black or white, whichever reads better on the colour. */
export const readableOn = (hex: string) => {
  const c = toRgb(hex);
  return contrast(c, [255, 255, 255]) >= contrast(c, [20, 25, 29]) ? "#ffffff" : "#14191d";
};

export function isDark(s: Settings = state) {
  return s.theme === "dark" || (s.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
}

function logoSvg(color: string, fg: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><path d="M9 9h14v3.5h-5.2V24h-3.6V12.5H9z" fill="${fg}"/></svg>`;
}

export function applyTheme() {
  const dark = isDark();
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";

  // The accent is lightened a little on dark backgrounds so it keeps its contrast.
  const base = toRgb(state.accent);
  const accent = toHex(dark ? mix(base, [255, 255, 255], 0.28) : base);
  const fg = readableOn(accent);
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-fg", fg);

  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) icon.href = `data:image/svg+xml,${encodeURIComponent(logoSvg(state.accent, readableOn(state.accent)))}`;
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute("content", state.accent);
}

export function updateSettings(patch: Partial<Settings>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage may be blocked; keep the in-memory value */
  }
  applyTheme();
  listeners.forEach((l) => l());
}

/** Restores everything except the setup flag. */
export function resetSettings() {
  updateSettings({ ...defaults, setupDone: state.setupDone });
}

export const getSettings = () => state;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings);
}

export function useIsDark(): boolean {
  const s = useSettings();
  const sys = useSyncExternalStore(
    (cb) => { const m = matchMedia("(prefers-color-scheme: dark)"); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  return s.theme === "dark" || (s.theme === "system" && sys);
}

/** Narrow screens switch to the single-area mobile layout when the mode is "auto". */
const MOBILE_QUERY = "(max-width: 767px)";
export function useIsMobile(): boolean {
  const { layoutMode } = useSettings();
  const narrow = useSyncExternalStore(
    (cb) => { const m = matchMedia(MOBILE_QUERY); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => matchMedia(MOBILE_QUERY).matches,
  );
  return layoutMode === "mobile" || (layoutMode === "auto" && narrow);
}
