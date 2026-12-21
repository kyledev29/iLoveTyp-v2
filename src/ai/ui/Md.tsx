import { useEffect, useState } from "react";

type Libs = { render: (text: string) => string };
let libs: Promise<Libs> | null = null;
/**
 * Markdown for the assistant's messages. The text comes from a model that has read the user's files and package READMEs,
 * so it is untrusted: it is sanitized, links open in a new tab, and images are removed (a remote image could carry data out in its address).
 */
const load = () => (libs ??= Promise.all([import("marked"), import("dompurify")]).then(([m, d]) => {
  const purify = d.default(window);
  purify.addHook("afterSanitizeAttributes", (node) => { if (node.tagName === "A") { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer"); } });
  return { render: (text: string) => purify.sanitize(m.marked.parse(text, { async: false, gfm: true, breaks: true }) as string, { FORBID_TAGS: ["img", "style", "form", "input", "iframe"] }) };
}));

export function Md({ text }: { text: string }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void load().then((l) => { if (live) setHtml(l.render(text)); });
    return () => { live = false; };
  }, [text]);
  if (html === null) return <div className="md md-chat whitespace-pre-wrap">{text}</div>;
  return <div className="md md-chat" dangerouslySetInnerHTML={{ __html: html }} />;
}
