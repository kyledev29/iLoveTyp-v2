import type { Extension } from "@codemirror/state";

/** What the editor knows about a file, decided from its name. Typst is bundled; the rest load on demand. */
export type LangKind = "typst" | "json" | "xml" | "html" | "css" | "javascript" | "typescript" | "markdown" | "yaml" | "plain";

export function langOf(path: string): LangKind {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  switch (ext) {
    case "typ": return "typst";
    case "json": case "jsonc": case "json5": return "json";
    case "xml": case "svg": case "plist": case "rss": case "atom": case "kml": case "gpx": case "xhtml": return "xml";
    case "html": case "htm": return "html";
    case "css": case "scss": case "less": return "css";
    case "js": case "mjs": case "cjs": case "jsx": return "javascript";
    case "ts": case "tsx": return "typescript";
    case "md": case "markdown": return "markdown";
    case "yml": case "yaml": return "yaml";
    default: return "plain";
  }
}

/** Language support for everything except Typst. Each one is its own chunk, fetched the first time such a file is opened (and cached for offline use). */
export async function loadLanguage(kind: LangKind): Promise<Extension> {
  switch (kind) {
    case "json": return (await import("@codemirror/lang-json")).json();
    case "xml": return (await import("@codemirror/lang-xml")).xml();
    case "html": return (await import("@codemirror/lang-html")).html();
    case "css": return (await import("@codemirror/lang-css")).css();
    case "javascript": return (await import("@codemirror/lang-javascript")).javascript({ jsx: true });
    case "typescript": return (await import("@codemirror/lang-javascript")).javascript({ jsx: true, typescript: true });
    case "markdown": return (await import("@codemirror/lang-markdown")).markdown();
    case "yaml": return (await import("@codemirror/lang-yaml")).yaml();
    default: return [];
  }
}
