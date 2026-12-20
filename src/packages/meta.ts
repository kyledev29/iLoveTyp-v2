import {
  BarChart3, BookOpen, Boxes, Briefcase, ClipboardList, Contact, FileText, GraduationCap, Image, Languages,
  type LucideIcon, Newspaper, PanelsTopLeft, PartyPopper, Plug, Presentation, Puzzle, Tag, Terminal, Type, Wrench,
} from "lucide-react";
import type { CatalogEntry } from "./catalog";

export interface CategoryMeta { label: string; blurb: string; icon: LucideIcon }
/** Categories used by the Typst package registry. Unknown ones still work: they get a generated label and a tag icon. */
export const CATEGORIES: Record<string, CategoryMeta> = {
  presentation: { label: "Presentation", blurb: "Slide decks and talks", icon: Presentation },
  thesis: { label: "Thesis", blurb: "Bachelor's, master's and doctoral theses", icon: GraduationCap },
  paper: { label: "Paper", blurb: "Journal and conference articles", icon: FileText },
  report: { label: "Report", blurb: "Lab, technical and business reports", icon: ClipboardList },
  book: { label: "Book", blurb: "Long-form books and manuals", icon: BookOpen },
  cv: { label: "CV", blurb: "Résumés and cover letters", icon: Contact },
  poster: { label: "Poster", blurb: "Scientific and event posters", icon: Image },
  flyer: { label: "Flyer", blurb: "Flyers, brochures and leaflets", icon: Newspaper },
  office: { label: "Office", blurb: "Letters, invoices and everyday documents", icon: Briefcase },
  visualization: { label: "Visualization", blurb: "Charts, plots and diagrams", icon: BarChart3 },
  components: { label: "Components", blurb: "Building blocks for your documents", icon: Puzzle },
  layout: { label: "Layout", blurb: "Pages, columns, grids and positioning", icon: PanelsTopLeft },
  text: { label: "Text", blurb: "Typography, fonts and text tools", icon: Type },
  scripting: { label: "Scripting", blurb: "Helpers for code and automation", icon: Terminal },
  model: { label: "Model", blurb: "Domain models: math, logic, science", icon: Boxes },
  integration: { label: "Integration", blurb: "Connect Typst to other tools and formats", icon: Plug },
  utility: { label: "Utility", blurb: "Small tools that save time", icon: Wrench },
  fun: { label: "Fun", blurb: "Games and playful experiments", icon: PartyPopper },
  languages: { label: "Languages", blurb: "Support for writing systems and locales", icon: Languages },
};

const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
export const categoryMeta = (id: string): CategoryMeta =>
  CATEGORIES[id] ?? { label: titleCase(id), blurb: "", icon: Tag };
export const categoryLabel = (id: string) => categoryMeta(id).label;

/** Rows of the Discover page, in order. Template-heavy categories show thumbnails. */
export const HOME_SECTIONS: { category: string; kind: "package" | "template" }[] = [
  { category: "presentation", kind: "template" },
  { category: "visualization", kind: "package" },
  { category: "thesis", kind: "template" },
  { category: "utility", kind: "package" },
  { category: "cv", kind: "template" },
  { category: "layout", kind: "package" },
];

/** Well-known packages: they open the Discover page and rank first when no better order exists. */
export const FEATURED = [
  "lilaq", "cetz", "touying", "fletcher", "codly", "unify", "glossarium", "physica", "showybox", "polylux",
  "tidy", "ctheorems", "cmarker", "mitex", "hydra", "pergamon", "charged-ieee", "modern-cv",
];

export function rank(entries: CatalogEntry[]): CatalogEntry[] {
  const pos = (e: CatalogEntry) => { const i = FEATURED.indexOf(e.name); return i < 0 ? Infinity : i; };
  return [...entries].sort((a, b) => pos(a) - pos(b) || b.updatedAt - a.updatedAt);
}

/** One featured package per day, stable within a day. */
export function featuredOfTheDay(byName: Map<string, CatalogEntry>): CatalogEntry | null {
  const pool = FEATURED.map((n) => byName.get(n)).filter((e): e is CatalogEntry => !!e && e.kind === "package");
  if (!pool.length) return null;
  return pool[Math.floor(Date.now() / 86_400_000) % pool.length];
}

export function formatDay(ts: number, locale: string): string {
  return ts ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(ts) : "";
}
export function formatAgo(ts: number, locale: string): string {
  if (!ts) return "";
  const diff = ts - Date.now();
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31_536_000_000], ["month", 2_592_000_000], ["week", 604_800_000], ["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000]];
  for (const [u, ms] of units) if (Math.abs(diff) >= ms) return rtf.format(Math.round(diff / ms), u);
  return rtf.format(0, "minute");
}
