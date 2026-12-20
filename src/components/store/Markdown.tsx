import { useEffect, useState } from "react";
import { Skeleton } from "./parts";

type Libs = { marked: typeof import("marked").marked; purify: typeof import("dompurify").default };
let libs: Promise<Libs> | null = null;
const load = () => (libs ??= Promise.all([import("marked"), import("dompurify")]).then(([m, d]) => ({ marked: m.marked, purify: d.default })));

// Relative links and images in a README point into the package folder; the hook reads these two bases.
let bases = { raw: "", page: "" };
let hooked = false;

function render({ marked, purify }: Libs, text: string, base: { raw: string; page: string }): string {
  if (!hooked) {
    hooked = true;
    purify.addHook("afterSanitizeAttributes", (node) => {
      const el = node as Element;
      if (el.tagName === "A") {
        const href = el.getAttribute("href");
        if (href && !href.startsWith("#")) {
          try {
            const url = new URL(href, bases.page);
            if (url.protocol === "http:" || url.protocol === "https:") { el.setAttribute("href", url.href); el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer"); }
            else el.removeAttribute("href");
          } catch { el.removeAttribute("href"); }
        }
      }
      if (el.tagName === "IMG") {
        const src = el.getAttribute("src");
        try {
          const url = new URL(src ?? "", bases.raw);
          if (url.protocol === "https:") { el.setAttribute("src", url.href); el.setAttribute("loading", "lazy"); el.setAttribute("referrerpolicy", "no-referrer"); }
          else el.remove();
        } catch { el.remove(); }
        el.removeAttribute("srcset");
      }
    });
  }
  bases = base;
  const html = marked.parse(text, { gfm: true, async: false }) as string;
  return purify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select"], FORBID_ATTR: ["style"] });
}

/** Renders untrusted Markdown (a package README) as sanitised HTML. */
export function Markdown({ text, base }: { text: string; base: { raw: string; page: string } }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setHtml(null);
    load().then((l) => { if (alive) setHtml(render(l, text, base)); }).catch(() => { if (alive) setHtml(""); });
    return () => { alive = false; };
  }, [text, base.raw, base.page]);
  if (html === null) return <div className="space-y-3"><Skeleton className="h-7 w-1/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-32 w-full" /></div>;
  if (!html) return <pre className="whitespace-pre-wrap text-sm">{text}</pre>;
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Plain text such as a LICENSE. */
export function PlainText({ text }: { text: string }) {
  return <pre className="whitespace-pre-wrap break-words font-mono text-[13px] leading-6">{text}</pre>;
}
