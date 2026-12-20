import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { Marked } from "marked";
import DOMPurify from "dompurify";
import { useI18n } from "../i18n";
import type { FileData } from "../compiler/protocol";

/** Own instances, so the hooks and options here never leak into the package README renderer. */
const marked = new Marked({ gfm: true });
const purify = DOMPurify(window);

export interface MarkdownPreviewHandle {
  /** Scrolls so that this (fractional, 1-based) source line is at the top of the preview. */
  scrollToLine: (line: number) => void;
}

interface Props {
  source: string;
  /** Path of the open file; relative links and images are resolved against its folder. */
  path: string;
  zoom: number;
  getFile: (path: string) => FileData | undefined;
  onOpenFile: (path: string) => void;
}

/** "docs/a.md" + "../img/x.png" -> "img/x.png". A leading "/" means the project root. */
export function resolvePath(from: string, rel: string): string | null {
  let target = rel.split(/[?#]/)[0];
  try { target = decodeURIComponent(target); } catch { /* keep as typed */ }
  if (!target) return null;
  const parts = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(seg);
  }
  return parts.join("/");
}

const slug = (s: string) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-");

// The sanitiser hook is global to this instance, so the per-render context is passed through a variable.
let ctx: { path: string; url: (p: string) => string | null; slugs: Map<string, number> } | null = null;
let hooked = false;
function installHook() {
  if (hooked) return;
  hooked = true;
  purify.addHook("afterSanitizeAttributes", (node) => {
    const el = node as Element;
    if (!ctx) return;
    if (/^H[1-6]$/.test(el.tagName)) {
      const base = slug(el.textContent ?? "") || "section";
      const n = ctx.slugs.get(base) ?? 0;
      ctx.slugs.set(base, n + 1);
      el.setAttribute("id", `user-content-${n ? `${base}-${n}` : base}`);
    }
    if (el.tagName === "A") {
      const href = el.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      if (/^(https?:|mailto:)/i.test(href)) { el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer"); return; }
      const target = /^[a-z][a-z0-9+.-]*:/i.test(href) ? null : resolvePath(ctx.path, href);
      if (target) { el.setAttribute("data-file", target); el.setAttribute("href", "#"); } else el.removeAttribute("href");
    }
    if (el.tagName === "IMG") {
      const src = el.getAttribute("src") ?? "";
      el.removeAttribute("srcset");
      if (/^https:/i.test(src)) { el.setAttribute("loading", "lazy"); el.setAttribute("referrerpolicy", "no-referrer"); return; }
      if (/^data:image\//i.test(src)) return;
      const target = /^[a-z][a-z0-9+.-]*:/i.test(src) ? null : resolvePath(ctx.path, src);
      const url = target ? ctx.url(target) : null;
      if (url) el.setAttribute("src", url); else { el.removeAttribute("src"); el.setAttribute("data-missing", src); }
    }
  });
}

/** Each top-level block is wrapped with the source line it starts on, which is what scroll sync works from. */
function toHtml(src: string): string {
  const tokens = marked.lexer(src);
  let line = 1, out = "";
  for (const tok of tokens) {
    const html = tok.type === "space" ? "" : (marked.parser([tok]) as string);
    if (html.trim()) out += `<div data-line="${line}">${html}</div>`;
    line += (tok.raw.match(/\n/g) ?? []).length;
  }
  return out;
}

export const MarkdownPreview = forwardRef<MarkdownPreviewHandle, Props>(function MarkdownPreview({ source, path, zoom, getFile, onOpenFile }, ref) {
  const { t } = useI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const urls = useRef(new Map<string, { data: FileData; url: string }>());
  useEffect(() => { const m = urls.current; return () => { for (const { url } of m.values()) URL.revokeObjectURL(url); m.clear(); }; }, []);

  /** A blob URL for an image in the project, reused while the file's content is unchanged. */
  const urlFor = (p: string): string | null => {
    const data = getFile(p);
    if (data === undefined) return null;
    const hit = urls.current.get(p);
    if (hit && hit.data === data) return hit.url;
    if (hit) URL.revokeObjectURL(hit.url);
    const type = /\.svg$/i.test(p) ? "image/svg+xml" : undefined;
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type }));
    urls.current.set(p, { data, url });
    return url;
  };

  const html = useMemo(() => {
    installHook();
    ctx = { path, url: urlFor, slugs: new Map() };
    try {
      return purify.sanitize(toHtml(source), { FORBID_TAGS: ["style", "form", "button", "textarea", "select"], FORBID_ATTR: ["style"] });
    } finally { ctx = null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, path]);

  useImperativeHandle(ref, () => ({
    scrollToLine(line) {
      const box = scroller.current, root = content.current;
      if (!box || !root) return;
      const blocks = [...root.querySelectorAll<HTMLElement>(":scope > [data-line]")];
      if (!blocks.length) return;
      const lines = blocks.map((b) => Number(b.dataset.line));
      let i = 0;
      while (i + 1 < blocks.length && lines[i + 1] <= line) i++;
      const origin = root.getBoundingClientRect().top;
      const top = blocks[i].getBoundingClientRect().top - origin;
      const next = i + 1 < blocks.length ? blocks[i + 1].getBoundingClientRect().top - origin : root.getBoundingClientRect().height;
      const span = (i + 1 < blocks.length ? lines[i + 1] : lines[i] + 1) - lines[i];
      const frac = Math.min(1, Math.max(0, (line - lines[i]) / Math.max(1, span)));
      box.scrollTop = root.offsetTop + top + frac * (next - top);
    },
  }), []);

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    const file = a.getAttribute("data-file"), href = a.getAttribute("href") ?? "";
    if (file) { e.preventDefault(); if (getFile(file) !== undefined) onOpenFile(file); return; }
    if (href.startsWith("#")) {
      e.preventDefault();
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch { /* keep */ }
      const want = `user-content-${slug(id)}`;
      [...(content.current?.querySelectorAll("[id]") ?? [])].find((n) => n.id === want)?.scrollIntoView({ block: "start" });
    }
  };

  return (
    <div ref={scroller} className="h-full overflow-auto bg-sunken p-3 sm:p-5">
      <div className="mx-auto max-w-3xl rounded-md border border-line bg-surface px-5 py-4 shadow-sm sm:px-8 sm:py-6" style={{ zoom }}>
        {source.trim()
          ? <div ref={content} className="md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
          : <p ref={content as never} className="text-sm text-muted">{t("editor.md.empty")}</p>}
      </div>
    </div>
  );
});
