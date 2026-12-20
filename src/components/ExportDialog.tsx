import { useMemo, useState } from "react";
import { Archive, FileCode, FileText, Image as ImageIcon } from "lucide-react";
import { useI18n } from "../i18n";
import { Dialog } from "./Dialog";
import { Button } from "./ui";
import { safeFileName } from "../lib/download";
import { exportPageImages, exportPdf, exportSource, parsePageRange, type ExportFormat, type PageChoice } from "../project/exporter";

const FORMATS: { id: ExportFormat; icon: typeof FileText }[] = [
  { id: "pdf", icon: FileText },
  { id: "png", icon: ImageIcon },
  { id: "svg", icon: FileCode },
  { id: "source", icon: Archive },
];
const SCALES = [1, 2, 3, 4] as const;

export function ExportDialog({ projectId, baseName, main, pageCount, currentPage, flush, onClose }: {
  projectId: string;
  baseName: string;
  /** The file whose preview is exported. */
  main: string;
  /** Pages in the last compiled preview (0 when unknown). */
  pageCount: number;
  /** 0-based page in view. */
  currentPage: number;
  /** Writes pending edits so that the export sees the latest text. */
  flush: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [mode, setMode] = useState<PageChoice["kind"]>("all");
  const [custom, setCustom] = useState("");
  const [scale, setScale] = useState<number>(2);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string>("");
  const [error, setError] = useState("");

  const paged = format === "png" || format === "svg";
  const name = safeFileName(baseName, format === "source" ? "project" : "document");

  const range = useMemo(() => (mode === "custom" ? parsePageRange(custom, pageCount) : null), [mode, custom, pageCount]);
  const rangeError = range && !range.ok && range.code !== "empty"
    ? range.code === "range" && pageCount > 0 ? t("export.errRange", { count: pageCount }) : t("export.errSyntax")
    : "";
  const invalid = paged && mode === "custom" && !!range && !range.ok;

  const choice: PageChoice = mode === "all" ? { kind: "all" } : mode === "current" ? { kind: "current", page: currentPage } : { kind: "custom", text: custom };
  const shown = pageCount > 0 ? Math.min(currentPage + 1, pageCount) : currentPage + 1;

  const output = format === "pdf" ? `${name}.pdf`
    : format === "source" ? `${name}.zip`
    : `${name}-${format}.zip`;

  const go = async () => {
    setBusy(true); setError(""); setProgress(t("export.preparing"));
    try {
      await flush();
      if (format === "pdf") await exportPdf(main, baseName);
      else if (format === "source") await exportSource(projectId, baseName);
      else {
        await exportPageImages({
          format, main, baseName, choice, scale,
          onProgress: (done, total) => setProgress(t("export.progress", { done, total })),
        });
      }
      onClose();
    } catch (e) {
      setError(t("export.failed", { message: e instanceof Error ? e.message : String(e) }));
      setBusy(false); setProgress("");
    }
  };

  return (
    <Dialog
      title={t("export.title")}
      size="lg"
      onClose={busy ? () => undefined : onClose}
      footer={<>
        <Button variant="ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={busy || invalid || (mode === "custom" && paged && !custom.trim())} onClick={() => void go()}>
          {busy ? t("export.exporting") : t("export.action")}
        </Button>
      </>}
    >
      <div className="space-y-5">
        <fieldset disabled={busy} className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t("export.format")}</legend>
          <div role="radiogroup" aria-label={t("export.format")} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {FORMATS.map(({ id, icon: Icon }) => {
              const on = format === id;
              return (
                <button key={id} type="button" role="radio" aria-checked={on} onClick={() => { setFormat(id); setError(""); }}
                  className={`flex items-start gap-3 rounded-md border p-3 text-left transition-colors ${on ? "border-accent bg-accent/10" : "border-line hover:bg-sunken"}`}>
                  <Icon size={20} className={`mt-0.5 shrink-0 ${on ? "text-accent" : "text-muted"}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{t(`export.${id}.name`)}</span>
                    <span className="block text-xs text-muted">{t(`export.${id}.desc`)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {paged && (
          <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-1 text-sm font-medium">{t("export.pages")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="export-pages" className="accent-accent" checked={mode === "all"} onChange={() => setMode("all")} />
              {pageCount > 0 ? t("export.pagesAllCount", { count: pageCount }) : t("export.pagesAll")}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="export-pages" className="accent-accent" checked={mode === "current"} onChange={() => setMode("current")} />
              {t("export.pagesCurrent", { page: shown })}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="export-pages" className="accent-accent" checked={mode === "custom"} onChange={() => setMode("custom")} />
              {t("export.pagesCustom")}
            </label>
            {mode === "custom" && (
              <div className="pl-6">
                <input autoFocus value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={t("export.pagesPlaceholder")}
                  aria-label={t("export.pagesCustom")} aria-invalid={!!rangeError}
                  className="w-full rounded-md border border-line bg-bg px-3 py-1.5 text-sm" />
                <p className={`mt-1 text-xs ${rangeError ? "text-danger" : "text-muted"}`}>{rangeError || t("export.pagesHint")}</p>
              </div>
            )}
          </fieldset>
        )}

        {format === "png" && (
          <fieldset disabled={busy} className="flex items-center justify-between gap-3">
            <legend className="sr-only">{t("export.resolution")}</legend>
            <label htmlFor="export-scale" className="text-sm font-medium">{t("export.resolution")}</label>
            <select id="export-scale" value={scale} onChange={(e) => setScale(Number(e.target.value))}
              className="rounded-md border border-line bg-bg px-2 py-1.5 text-sm">
              {SCALES.map((s) => <option key={s} value={s}>{t("export.scale", { scale: s, dpi: s * 72 })}</option>)}
            </select>
          </fieldset>
        )}

        <p className="text-xs text-muted">
          {paged ? t("export.outputPages", { file: output, name, ext: format }) : t("export.output", { file: output })}
        </p>
        {progress && <p role="status" className="text-sm">{progress}</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </Dialog>
  );
}
