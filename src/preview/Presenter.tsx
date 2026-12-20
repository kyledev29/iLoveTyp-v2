import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useI18n } from "../i18n";
import type { PageRect } from "./controller";
import { classifyLink, linkHref } from "./links";

/**
 * Full-screen slide show. It clones the live preview SVG once and then only changes the
 * viewBox to frame one page, so every page is already rendered when you move to it.
 */
export function Presenter({ svg, pages, start, onClose }: { svg: SVGSVGElement; pages: PageRect[]; start: number; onClose: () => void }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const clone = useRef<SVGSVGElement | null>(null);
  const bg = useRef<SVGRectElement | null>(null);
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), Math.max(pages.length - 1, 0)));
  const [hint, setHint] = useState(true);

  useEffect(() => {
    const c = svg.cloneNode(true) as SVGSVGElement;
    c.querySelectorAll("foreignObject").forEach((n) => n.remove()); // invisible text-selection layer
    c.removeAttribute("width"); c.removeAttribute("height");
    c.style.cssText = "width:100%;height:100%;display:block;overflow:hidden";
    c.setAttribute("preserveAspectRatio", "xMidYMid meet");
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("fill", "#fff");
    c.insertBefore(rect, c.firstChild);
    bg.current = rect; clone.current = c;
    host.current?.replaceChildren(c);
    document.documentElement.requestFullscreen?.().catch(() => undefined);
    const onFs = () => { if (!document.fullscreenElement) onClose(); };
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svg]);

  useEffect(() => {
    const p = pages[index];
    if (!p || !clone.current || !bg.current) return;
    clone.current.setAttribute("viewBox", `${p.x} ${p.y} ${p.w} ${p.h}`);
    for (const [k, v] of Object.entries({ x: p.x, y: p.y, width: p.w, height: p.h })) bg.current.setAttribute(k, String(v));
  }, [index, pages]);

  const page = pages[index];

  const go = useCallback((d: number) => setIndex((i) => Math.min(Math.max(i + d, 0), pages.length - 1)), [pages.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const next = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"], prev = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
      if (next.includes(e.key)) { e.preventDefault(); go(1); }
      else if (prev.includes(e.key)) { e.preventDefault(); go(-1); }
      else if (e.key === "Home") setIndex(0);
      else if (e.key === "End") setIndex(pages.length - 1);
      else if (e.key === "Escape") onClose();
      setHint(false);
    };
    addEventListener("keydown", onKey);
    const timer = window.setTimeout(() => setHint(false), 3500);
    return () => { removeEventListener("keydown", onKey); window.clearTimeout(timer); };
  }, [go, onClose, pages.length]);

  return (
    <div role="dialog" aria-modal="true" aria-label={t("present.title")} className="fixed inset-0 z-[60] bg-black"
      onClick={(e) => {
        const href = linkHref(e.target);
        if (href !== null) { // links must not navigate the app away; only web links do anything here
          e.preventDefault(); e.stopPropagation();
          const l = classifyLink(href, "", () => false);
          if (l.kind === "external") window.open(l.url, "_blank", "noopener,noreferrer");
          return;
        }
        const x = e.clientX / innerWidth; go(x < 0.33 ? -1 : 1); setHint(false);
      }}>
      {/* The frame has exactly the page's aspect ratio and is centred, so the SVG has no letterbox margin where the neighbouring
          pages of the stacked document (above/below) could show through, whatever the orientation of the screen. */}
      <div className="absolute inset-0 flex items-center justify-center">
        <div ref={host} className="relative max-h-full max-w-full overflow-hidden"
          style={page ? { aspectRatio: `${page.w} / ${page.h}`, width: `min(100vw, 100dvh * ${page.w / page.h})` } : { width: "100%", height: "100%" }} />
      </div>
      <div className="pointer-events-none absolute bottom-3 right-4 rounded bg-black/60 px-2.5 py-1 text-sm text-white" aria-live="polite">
        {index + 1} / {pages.length}
      </div>
      <button aria-label={t("present.exit")} title={t("present.exit")} onClick={(e) => { e.stopPropagation(); onClose(); }}
        className="absolute right-3 top-3 rounded-full bg-black/50 p-2 text-white opacity-60 hover:opacity-100"><X size={18} /></button>
      {hint && <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded bg-black/70 px-3 py-1.5 text-sm text-white">{t("present.hint")}</div>}
    </div>
  );
}
