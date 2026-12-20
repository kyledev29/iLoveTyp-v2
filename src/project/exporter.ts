import { getCompiler } from "../compiler/client";
import { downloadBlob, safeFileName } from "../lib/download";
import { createZip, type ZipEntry } from "../lib/zip";
import { artifactToSvg } from "../preview/controller";
import { countPages, splitPages, svgToPng } from "../preview/pages";
import { projectZip } from "./archive";

export type ExportFormat = "pdf" | "png" | "svg" | "source";
export type PageChoice = { kind: "all" } | { kind: "current"; page: number } | { kind: "custom"; text: string };
export type RangeResult = { ok: true; pages: number[] } | { ok: false; code: "empty" | "syntax" | "range" };

/**
 * Parses "1-3, 5, 8-" into page numbers (1-based, sorted, no duplicates).
 * With `total` of 0 (document size not known yet) only the syntax is checked.
 */
export function parsePageRange(text: string, total: number): RangeResult {
  const tokens = text.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  if (!tokens.length) return { ok: false, code: "empty" };
  const out = new Set<number>();
  for (const tok of tokens) {
    let m: RegExpExecArray | null;
    let from: number, to: number | null; // null = "to the last page"
    if ((m = /^(\d+)$/.exec(tok))) { from = +m[1]; to = from; }
    else if ((m = /^(\d+)\s*-\s*(\d+)$/.exec(tok))) { from = +m[1]; to = +m[2]; if (from > to) return { ok: false, code: "syntax" }; }
    else if ((m = /^(\d+)\s*-$/.exec(tok))) { from = +m[1]; to = null; }
    else if ((m = /^-\s*(\d+)$/.exec(tok))) { from = 1; to = +m[1]; }
    else return { ok: false, code: "syntax" };

    if (from < 1 || (to !== null && to < 1)) return { ok: false, code: "range" };
    if (total <= 0) continue; // size unknown: syntax only
    const last = to ?? total;
    if (from > total || last > total) return { ok: false, code: "range" };
    for (let p = from; p <= last; p++) out.add(p);
  }
  return { ok: true, pages: [...out].sort((a, b) => a - b) };
}

/** PDF export: one file, unchanged behaviour. */
export async function exportPdf(main: string, baseName: string) {
  const pdf = await getCompiler().client.pdf(main);
  downloadBlob(new Blob([pdf as BlobPart], { type: "application/pdf" }), `${safeFileName(baseName, "document")}.pdf`);
}

/** PNG or SVG export: one file per page, never joined, delivered as a ZIP. */
export async function exportPageImages(o: {
  format: "png" | "svg";
  main: string;
  baseName: string;
  choice: PageChoice;
  /** Pixels per point for PNG (2 = 144 dpi). */
  scale: number;
  onProgress?: (done: number, total: number) => void;
}) {
  const name = safeFileName(o.baseName, "document");
  const svg = await artifactToSvg(await getCompiler().client.vector(o.main));
  const total = countPages(svg);
  if (!total) throw new Error("The document has no pages to export");

  let pick: number[] | undefined;
  if (o.choice.kind === "current") pick = [Math.min(Math.max(o.choice.page + 1, 1), total)];
  else if (o.choice.kind === "custom") {
    const r = parsePageRange(o.choice.text, total);
    if (!r.ok) throw new Error(r.code === "range" ? `The document has ${total} page${total === 1 ? "" : "s"}` : "Enter page numbers like 1-3, 5");
    pick = r.pages;
  }

  const { pages } = splitPages(svg, { textLayer: o.format === "svg" }, pick);
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [];
  for (const [i, p] of pages.entries()) {
    const file = `${name}-${p.number}.${o.format}`;
    entries.push({ path: file, data: o.format === "png" ? await svgToPng(p.svg, p.width, p.height, o.scale) : enc.encode(p.svg) });
    o.onProgress?.(i + 1, pages.length);
  }
  downloadBlob(await createZip(entries), `${name}-${o.format}.zip`);
}

/** Source export: every file of the project in a ZIP. */
export async function exportSource(projectId: string, baseName: string) {
  downloadBlob(await projectZip(projectId), `${safeFileName(baseName, "project")}.zip`);
}
