import { createTypstRenderer, type RenderSession, type TypstRenderer } from "@myriaddreamin/typst.ts/renderer";
import { patchRoot } from "@myriaddreamin/typst.ts/render/svg/patch";

let rendererPromise: Promise<TypstRenderer> | null = null;
export function getRenderer(): Promise<TypstRenderer> {
  rendererPromise ??= (async () => {
    const r = createTypstRenderer();
    await r.init({ getModule: () => new URL(`${import.meta.env.BASE_URL}wasm/renderer.wasm`, location.href) });
    return r;
  })().catch((e) => { rendererPromise = null; throw e; });
  return rendererPromise;
}

/** Space between pages, in SVG user units (pt). */
const GAP = 14;

export interface PageRect { x: number; y: number; w: number; h: number }

/**
 * Owns one render session. The first document is rendered as SVG; every later compile
 * arrives as a delta that is merged into the session, and only the changed SVG groups
 * are patched into the existing DOM (typst.ts SVG diff).
 *
 * Pages are separated by shifting each page group with the CSS `translate` property
 * (it composes with the `transform` attribute that the diff keeps patching) and by
 * drawing a white backdrop behind each page in a sibling layer.
 */
export class PreviewController {
  private session?: RenderSession;
  private release?: () => void;
  private busy: Promise<unknown> = Promise.resolve();
  private stage = document.createElement("div");
  private backdrops = document.createElement("div");
  private svg: SVGSVGElement | null = null;
  private rects: PageRect[] = [];

  constructor(private container: HTMLElement, zoom: number) {
    this.stage.className = "stage";
    this.backdrops.className = "backdrops";
    this.stage.append(this.backdrops);
    container.replaceChildren(this.stage);
    this.setZoom(zoom);
  }

  get mounted() { return !!this.session; }
  get pages(): PageRect[] { return this.rects; }
  get svgElement(): SVGSVGElement | null { return this.svg; }

  /** 100% = fit the pane width; the SVG scales with its viewBox, so no re-render is needed. */
  setZoom(zoom: number) {
    this.container.style.width = `${zoom * 100}%`;
    this.container.style.maxWidth = "none";
  }

  /** Index of the page that fills most of the scroll area (used by "present from current page"). */
  currentPage(scroller: HTMLElement): number {
    const s = scroller.getBoundingClientRect();
    let best = 0, bestArea = -1;
    Array.from(this.backdrops.children).forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const area = Math.max(0, Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top));
      if (area > bestArea) { bestArea = area; best = i; }
    });
    return best;
  }

  /** Returns false when a delta cannot be applied because nothing is mounted yet. */
  apply(mode: "new" | "diff", delta: Uint8Array): Promise<boolean> {
    const job = this.busy.then(() => this.applyNow(mode, delta));
    this.busy = job.catch(() => undefined);
    return job;
  }

  private async applyNow(mode: "new" | "diff", delta: Uint8Array): Promise<boolean> {
    const renderer = await getRenderer();
    if (mode === "new") {
      this.teardown(); // a full document starts a fresh session so diffs have a clean baseline
      await this.mount(renderer, delta);
      this.layout();
      return true;
    }
    if (!this.session || !this.svg) return false;
    renderer.manipulateData({ renderSession: this.session, action: "merge", data: delta });
    const next = new DOMParser().parseFromString(renderer.renderSvgDiff({ renderSession: this.session }), "image/svg+xml").documentElement;
    patchRoot(this.svg, next as unknown as SVGElement);
    this.layout();
    return true;
  }

  private layout() {
    const svg = this.svg;
    if (!svg) return;
    const pages = Array.from(svg.querySelectorAll<SVGGElement>("g.typst-page")).map((g) => {
      const m = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(g.getAttribute("transform") ?? "");
      return { g, y: m ? parseFloat(m[2]) : 0, w: parseFloat(g.dataset.pageWidth ?? "0"), h: parseFloat(g.dataset.pageHeight ?? "0") };
    }).sort((a, b) => a.y - b.y); // DOM order is not page order

    let width = 0, height = 0;
    this.rects = pages.map((p, i) => {
      p.g.style.translate = `0 ${i * GAP}px`;
      const rect = { x: 0, y: p.y + i * GAP, w: p.w, h: p.h };
      width = Math.max(width, rect.w);
      height = Math.max(height, rect.y + rect.h);
      return rect;
    });

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.removeAttribute("height");
    svg.style.width = "100%";
    svg.style.height = "auto";
    svg.style.display = "block";

    this.backdrops.replaceChildren(...this.rects.map((r) => {
      const d = document.createElement("div");
      d.className = "page-backdrop";
      d.style.cssText = `left:${(r.x / width) * 100}%;top:${(r.y / height) * 100}%;width:${(r.w / width) * 100}%;height:${(r.h / height) * 100}%`;
      return d;
    }));
  }

  private mount(renderer: TypstRenderer, first: Uint8Array): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // The session is freed when this callback returns, so it parks until dispose().
      void renderer.runWithSession({ format: "vector", artifactContent: first }, async (session) => {
        try {
          this.session = session;
          // The first renderSvgDiff returns the whole document and becomes the diff baseline.
          const root = new DOMParser().parseFromString(renderer.renderSvgDiff({ renderSession: session }), "image/svg+xml").documentElement;
          this.svg?.remove();
          this.svg = document.importNode(root, true) as unknown as SVGSVGElement;
          this.stage.append(this.svg);
          resolve();
        } catch (e) {
          this.session = undefined;
          reject(e);
          return;
        }
        await new Promise<void>((r) => (this.release = r));
      });
    });
  }

  private teardown() {
    this.release?.();
    this.release = undefined;
    this.session = undefined;
  }

  dispose() {
    this.teardown();
    this.svg = null;
    this.container.replaceChildren();
  }
}

/** Renders a vector artifact (from the compiler) to a standalone SVG string. */
export async function artifactToSvg(artifact: Uint8Array): Promise<string> {
  const renderer = await getRenderer();
  return renderer.runWithSession({ format: "vector", artifactContent: artifact }, (session) =>
    renderer.renderSvg({ renderSession: session }),
  );
}
