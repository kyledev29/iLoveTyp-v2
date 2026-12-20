import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Minus, Plus, MoveHorizontal } from "lucide-react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import "pdfjs-dist/web/pdf_viewer.css";
import { useI18n } from "../i18n";

type Pdfjs = typeof import("pdfjs-dist");
let engine: Promise<Pdfjs> | null = null;
/** pdf.js and its worker are separate chunks, fetched the first time a PDF is opened. */
const loadPdfjs = () => (engine ??= (async () => {
  const [lib, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  return lib;
})().catch((e) => { engine = null; throw e; }));

interface Size { w: number; h: number }

/** One page. Drawn only while it is near the viewport, so a long document stays light on memory. */
function Page({ pdf, lib, num, size, scale, root }: { pdf: PDFDocumentProxy; lib: Pdfjs; num: number; size: Size; scale: number; root: HTMLElement | null }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    if (!host.current || !root) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root, rootMargin: "800px 0px" });
    io.observe(host.current);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const cv = canvas.current, layer = text.current;
    if (!cv || !layer) return;
    if (!near) { cv.width = cv.height = 0; layer.replaceChildren(); return; }
    let dead = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let tl: InstanceType<Pdfjs["TextLayer"]> | null = null;
    (async () => {
      const page: PDFPageProxy = await pdf.getPage(num);
      if (dead) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale });
      cv.width = Math.floor(viewport.width * dpr); cv.height = Math.floor(viewport.height * dpr);
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      task = page.render({ canvas: cv, canvasContext: ctx, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
      layer.replaceChildren();
      layer.style.setProperty("--total-scale-factor", String(scale));
      tl = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport });
      await Promise.all([task.promise, tl.render()]);
    })().catch(() => undefined); // cancelled renders reject; nothing to report
    return () => { dead = true; task?.cancel(); tl?.cancel(); };
  }, [near, pdf, lib, num, scale]);

  return (
    <div ref={host} data-page={num} className="relative mx-auto mb-3 bg-white shadow-md" style={{ width: size.w * scale, height: size.h * scale }}>
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <div ref={text} className="textLayer" />
    </div>
  );
}

/** Read-only PDF viewer: continuous scrolling, zoom, fit to width, selectable text. */
export default function PdfViewer({ data, name }: { data: Uint8Array; name: string }) {
  const { t } = useI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const [lib, setLib] = useState<Pdfjs | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(1);

  useEffect(() => {
    let dead = false;
    let task: { destroy: () => Promise<void> } | null = null;
    setPdf(null); setSizes([]); setError(null); setCurrent(1);
    (async () => {
      const l = await loadPdfjs();
      // pdf.js transfers the buffer to its worker, so it gets a copy and the project file stays intact.
      const loading = l.getDocument({ data: data.slice() });
      task = loading;
      const doc = await loading.promise;
      const out: Size[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const v = (await doc.getPage(i)).getViewport({ scale: 1 });
        out.push({ w: v.width, h: v.height });
        if (dead) return;
      }
      if (dead) return;
      setLib(l); setSizes(out); setPdf(doc);
    })().catch((e) => {
      if (dead) return;
      setError(e?.name === "PasswordException" ? t("editor.pdf.password") : t("editor.pdf.failed", { message: e instanceof Error ? e.message : String(e) }));
    });
    return () => { dead = true; void task?.destroy(); };
  }, [data, t]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el); setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const widest = useMemo(() => sizes.reduce((m, s) => Math.max(m, s.w), 0), [sizes]);
  const scale = zoom === "fit" ? (widest && width ? Math.max(0.25, Math.min(4, (width - 32) / widest)) : 1) : zoom;
  const step = (d: number) => setZoom(Math.min(4, Math.max(0.25, +((scale + d)).toFixed(2))));

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    let n = 1;
    for (const p of el.querySelectorAll<HTMLElement>("[data-page]")) { if (p.offsetTop <= mid) n = Number(p.dataset.page); else break; }
    setCurrent(n);
  };
  const goto = (n: number) => scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`)?.scrollIntoView({ block: "start" });
  const save = () => {
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/pdf" }));
    const a = document.createElement("a"); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const btn = "rounded p-1.5 text-muted hover:bg-sunken hover:text-fg";
  return (
    <div className="flex h-full min-h-0 flex-col bg-sunken">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line bg-surface px-2 text-sm text-muted" role="toolbar" aria-label="PDF">
        <span className="truncate pr-2" title={name}>{name}</span>
        <span className="ml-auto flex items-center gap-1">
          {pdf && <>
            <input aria-label={t("editor.pdf.page")} value={current} inputMode="numeric"
              onChange={(e) => { const n = Number(e.target.value); if (n >= 1 && n <= sizes.length) { setCurrent(n); goto(n); } }}
              className="w-10 rounded border border-line bg-bg px-1 py-0.5 text-center text-fg" />
            <span className="pr-2">{t("editor.pdf.of", { count: sizes.length })}</span>
          </>}
          <button className={btn} aria-label={t("editor.view.zoomOut")} title={t("editor.view.zoomOut")} onClick={() => step(-0.15)}><Minus size={15} /></button>
          <span className="w-11 text-center tabular-nums" aria-label={t("editor.zoom")}>{Math.round(scale * 100)}%</span>
          <button className={btn} aria-label={t("editor.view.zoomIn")} title={t("editor.view.zoomIn")} onClick={() => step(0.15)}><Plus size={15} /></button>
          <button className={`${btn} ${zoom === "fit" ? "text-accent" : ""}`} aria-pressed={zoom === "fit"} aria-label={t("editor.pdf.fit")} title={t("editor.pdf.fit")} onClick={() => setZoom("fit")}><MoveHorizontal size={15} /></button>
          <button className={btn} aria-label={t("editor.tree.download")} title={t("editor.tree.download")} onClick={save}><Download size={15} /></button>
        </span>
      </div>
      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-auto p-4">
        {pdf && lib && sizes.map((s, i) => <Page key={i} pdf={pdf} lib={lib} num={i + 1} size={s} scale={scale} root={scroller.current} />)}
        {!pdf && <p role={error ? "alert" : "status"} className={`absolute inset-0 flex items-center justify-center p-6 text-center text-sm ${error ? "text-danger" : "text-muted"}`}>{error ?? t("editor.pdf.loading")}</p>}
      </div>
    </div>
  );
}
