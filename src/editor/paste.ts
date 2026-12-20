import type { FmtLang } from "./format";

/** Folder (at the project root) that pasted and dropped files are stored in. */
export const ASSETS_DIR = "assets";

/** Image formats both Typst and a browser can show, so they are inserted as images. */
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
const MIME_EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg",
  "image/bmp": "bmp", "image/x-ms-bmp": "bmp", "image/tiff": "tiff", "image/avif": "avif", "image/heic": "heic", "image/x-icon": "ico",
  "application/pdf": "pdf", "text/plain": "txt", "text/csv": "csv", "application/json": "json", "application/zip": "zip",
};

export const isInsertableImage = (name: string) => IMAGE_EXT.test(name);

/** A file name that is safe inside a Typst string and a Markdown link: no spaces, quotes, brackets or slashes. */
export function assetName(name: string, mime = ""): string {
  let n = name.trim().replace(/^.*[\\/]/, "");
  const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(n);
  if (!hasExt) n = (n || "file") + "." + (MIME_EXT[mime.toLowerCase()] ?? (mime.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin"));
  const dot = n.lastIndexOf(".");
  let stem = n.slice(0, dot).replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  if (!stem) stem = "file";
  return stem + "." + n.slice(dot + 1).toLowerCase();
}

/** `image.png` → `image-1.png`, `image-2.png` … until `taken` no longer holds the name. */
export function uniqueName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf(".");
  const stem = name.slice(0, dot), ext = name.slice(dot);
  for (let i = 1; ; i++) if (!taken(`${stem}-${i}${ext}`)) return `${stem}-${i}${ext}`;
}

/** Path to `target` as seen from the file `from` (both relative to the project root): `a/b.typ` + `assets/x.png` → `../assets/x.png`. */
export function relativePath(from: string, target: string): string {
  const up = from.split("/").length - 1;
  return "../".repeat(up) + target;
}

const alt = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");

/** The markup that embeds an image, or links any other file. */
export function snippetFor(lang: FmtLang, path: string, image: boolean): string {
  const file = path.slice(path.lastIndexOf("/") + 1);
  if (lang === "typst") return image ? `#image("${path}")` : `#link("${path}")[${file}]`;
  return image ? `![${alt(path)}](${path})` : `[${file}](${path})`;
}

/**
 * Puts a block of markup on its own line(s) at the cursor, wherever the cursor is:
 *   `text|text`  →  `text` / `#image("…")` / `text`
 * `gap` is how many line breaks must separate the block from its neighbours (1 = next line, 2 = blank line, which
 * Markdown needs to make an image a block of its own). Existing line breaks count, so no stray blank lines appear.
 *
 * `left` / `right` are the text just before and after the replaced range; `atStart` / `atEnd` say whether that range
 * touches the start / end of the document. Returns the text to insert and where the cursor goes, relative to its start.
 */
export function placeBlock(left: string, right: string, block: string, gap: 1 | 2, atStart: boolean, atEnd: boolean): { insert: string; cursor: number } {
  const breaks = (s: string) => { let n = 0; for (const c of s) { if (c === "\n") n++; else if (c !== " " && c !== "\t" && c !== "\r") break; } return n; };
  const before = atStart ? gap : breaks([...left].reverse().join(""));
  const after = atEnd ? 0 : breaks(right);
  const prefix = "\n".repeat(Math.max(0, gap - before));
  const suffix = atEnd ? "\n" : "\n".repeat(Math.max(0, gap - after));
  // The cursor ends up at the start of the line after the block, so typing carries on below it.
  const cursor = prefix.length + block.length + (suffix.length || (atEnd ? 0 : 1));
  return { insert: prefix + block + suffix, cursor };
}

/**
 * Re-encodes an image the project cannot use as it is (BMP, AVIF, TIFF …) as PNG. Null when the browser cannot decode it.
 */
export async function convertToPng(file: File): Promise<File | null> {
  try {
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    return blob ? new File([blob], (file.name || "image").replace(/\.[^.]+$/, "") + ".png", { type: "image/png" }) : null;
  } catch { return null; }
}

/**
 * Should a paste be handled as files instead of text? Yes when the clipboard has files and no real text. Some systems
 * (Finder) put the file's name on the clipboard as text too, which counts as no text; a spreadsheet or Word copy also
 * carries a picture, but its text is real, so that stays an ordinary text paste.
 */
export function shouldTakeFiles(names: string[], text: string): boolean {
  if (!names.length) return false;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.every((l) => names.includes(l));
}

/** Is a position inside a fenced code block (``` or ~~~), given all the text before it? Pasted markup would be wrong there. */
export function insideCodeFence(textBefore: string): boolean {
  return ((textBefore.match(/^[ \t]*(`{3,}|~{3,})/gm) ?? []).length % 2) === 1;
}
