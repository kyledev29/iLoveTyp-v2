/** Splits a rendered Typst SVG (all pages in one image) into one standalone SVG per page. */
export interface PageSvg { number: number; width: number; height: number; svg: string }

const ref = /#([^"')\s;,]+)/g;

function pageBox(g: Element) {
  const m = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(g.getAttribute("transform") ?? "");
  return { x: m ? parseFloat(m[1]) : 0, y: m ? parseFloat(m[2]) : 0, w: parseFloat(g.getAttribute("data-page-width") ?? "0"), h: parseFloat(g.getAttribute("data-page-height") ?? "0") };
}

export interface SplitOptions {
  /** Keep the invisible text layer (selectable text). It must be off for rasterising, because it taints the canvas. */
  textLayer: boolean;
}

/** Number of pages in a rendered SVG. */
export function countPages(svg: string): number {
  return (svg.match(/class="typst-page"/g) ?? []).length;
}

/**
 * @param pick 1-based page numbers to produce (all pages when omitted)
 * Each result contains only the glyphs and definitions that its own page uses, so files stay small.
 */
export function splitPages(svg: string, options: SplitOptions, pick?: number[]): { total: number; pages: PageSvg[] } {
  // The embedded interaction script is not valid XML (it contains "&&" and "<"), so it must go before parsing.
  const doc = new DOMParser().parseFromString(svg.replace(/<script[\s\S]*?<\/script>/g, ""), "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || doc.querySelector("parsererror")) throw new Error("The rendered document could not be read");

  if (!options.textLayer) root.querySelectorAll("foreignObject").forEach((n) => n.remove());

  const pageEls = Array.from(root.children).filter((c) => c.localName === "g" && c.classList.contains("typst-page"))
    .map((el) => ({ el, ...pageBox(el) }))
    .sort((a, b) => a.y - b.y); // DOM order is not page order
  const total = pageEls.length;

  const ser = new XMLSerializer();
  const defsEls = Array.from(root.children).filter((c) => c.localName === "defs");
  const byId = new Map<string, Element>();
  for (const d of defsEls) for (const c of Array.from(d.children)) { const id = c.getAttribute("id"); if (id) byId.set(id, c); }
  const text = new Map<Element, string>();
  const markup = (e: Element) => { let s = text.get(e); if (s === undefined) { s = ser.serializeToString(e); text.set(e, s); } return s; };

  /** Ids reachable from a page: glyphs, clip paths, patterns… (and whatever those reference in turn). */
  const needed = (page: Element) => {
    const keep = new Set<string>(), queue: string[] = [];
    const scan = (s: string) => { for (const m of s.matchAll(ref)) if (byId.has(m[1]) && !keep.has(m[1])) { keep.add(m[1]); queue.push(m[1]); } };
    scan(markup(page));
    while (queue.length) scan(markup(byId.get(queue.pop()!)!));
    return keep;
  };

  const wanted = pick ? new Set(pick) : null;
  const pages: PageSvg[] = [];
  pageEls.forEach((p, i) => {
    const number = i + 1;
    if (wanted && !wanted.has(number)) return;
    const keep = needed(p.el);
    const out = root.cloneNode(false) as Element;
    out.setAttribute("width", String(p.w));
    out.setAttribute("height", String(p.h));
    out.setAttribute("viewBox", `${p.x} ${p.y} ${p.w} ${p.h}`);
    out.setAttribute("data-width", String(p.w));
    out.setAttribute("data-height", String(p.h));
    for (const child of Array.from(root.children)) {
      if (pageEls.some((q) => q.el === child)) continue;
      if (child.localName === "defs") {
        const d = child.cloneNode(false) as Element;
        for (const c of Array.from(child.children)) {
          const id = c.getAttribute("id");
          if (!id || keep.has(id)) d.append(c.cloneNode(true));
        }
        out.append(d);
      } else out.append(child.cloneNode(true));
    }
    out.append(p.el.cloneNode(true));
    pages.push({ number, width: p.w, height: p.h, svg: `<?xml version="1.0" encoding="UTF-8"?>\n${ser.serializeToString(out)}` });
  });
  return { total, pages };
}

/** Rasterises a standalone page SVG (made with `textLayer: false`) onto a white background. */
export async function svgToPng(svg: string, width: number, height: number, scale: number): Promise<Uint8Array> {
  const MAX_PIXELS = 80e6;
  let s = scale;
  if (width * height * s * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (width * height));
  const w = Math.max(1, Math.round(width * s)), h = Math.max(1, Math.round(height * s));

  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error("The page could not be rendered")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("The page is too large to render");
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error("The page is too large to render");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
