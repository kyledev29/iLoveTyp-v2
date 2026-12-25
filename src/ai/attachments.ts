/**
 * Files the user attaches to a chat message. A file goes to the model as it is when the model takes that kind of file;
 * otherwise it is turned into text; and if neither works the user is told why. Nothing is silently dropped.
 */
export type AttachKind = "text" | "image" | "pdf" | "docx";
export type AttachErrorCode = "image-unsupported" | "pdf-empty" | "unsupported" | "too-large" | "unreadable";

export class AttachmentError extends Error {
  constructor(public code: AttachErrorCode, public file: string, public detail = "") { super(`${code}: ${file}`); }
}

export interface Caps { images: boolean; pdf: boolean }
export interface InputFile { name: string; bytes: Uint8Array; type?: string }
export interface Prepared {
  name: string;
  kind: AttachKind;
  /** The original file, saved into the project. */
  bytes: Uint8Array;
  /** The file itself, for a model that accepts it. */
  native?: { type: "file"; data: Uint8Array; mediaType: string; filename: string };
  /** The file as text, put into the message. */
  text?: string;
  truncated?: boolean;
}

export const LIMITS = { textBytes: 2_000_000, textChars: 60_000, imageBytes: 5_000_000, pdfBytes: 20_000_000, docxBytes: 10_000_000, pdfPages: 50 };
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const ext = (n: string) => n.slice(n.lastIndexOf(".") + 1).toLowerCase();

/** UTF-8 text without control bytes (checked on the first 64 KB). */
function decodeText(bytes: Uint8Array): string | null {
  const head = bytes.subarray(0, 65_536);
  if (head.includes(0)) return null;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head.length < bytes.length ? head.subarray(0, head.length - 3) : head); // the cut may split a character
    return new TextDecoder("utf-8").decode(bytes);
  } catch { return null; }
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** The text of a Word document: paragraphs, tabs and line breaks, no styling. */
export async function docxToText(bytes: Uint8Array): Promise<string> {
  const { ZipReader, BlobReader, TextWriter } = await import("@zip.js/zip.js");
  const zip = new ZipReader(new BlobReader(new Blob([bytes as BlobPart])));
  try {
    const entry = (await zip.getEntries()).find((e) => e.filename === "word/document.xml");
    if (!entry || entry.directory) throw new Error("no document.xml");
    const xml = await entry.getData!(new TextWriter());
    return xml
      .replace(/<w:tab\b[^>]*\/>/g, "\t").replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
        if (e[0] === "#") { const c = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) ? String.fromCodePoint(c) : m; }
        return entities[e.toLowerCase()] ?? m;
      })
      .replace(/\n{3,}/g, "\n\n").trim();
  } finally { await zip.close(); }
}

const cut = (text: string) => (text.length > LIMITS.textChars ? { text: text.slice(0, LIMITS.textChars), truncated: true } : { text, truncated: false });

export async function prepareAttachment(file: InputFile, caps: Caps): Promise<Prepared> {
  const { name, bytes } = file, e = ext(name);

  if (e in IMAGE_TYPES) {
    if (!caps.images) throw new AttachmentError("image-unsupported", name);
    if (bytes.length > LIMITS.imageBytes) throw new AttachmentError("too-large", name, `${LIMITS.imageBytes / 1_000_000} MB`);
    return { name, bytes, kind: "image", native: { type: "file", data: bytes, mediaType: IMAGE_TYPES[e], filename: name } };
  }

  if (e === "pdf") {
    if (bytes.length > LIMITS.pdfBytes) throw new AttachmentError("too-large", name, `${LIMITS.pdfBytes / 1_000_000} MB`);
    if (caps.pdf) return { name, bytes, kind: "pdf", native: { type: "file", data: bytes, mediaType: "application/pdf", filename: name } };
    let text: string;
    try { text = await (await import("./pdfText")).pdfToText(bytes, LIMITS.pdfPages); }
    catch { throw new AttachmentError("unreadable", name); }
    if (!text.trim()) throw new AttachmentError("pdf-empty", name); // a scan: there is no text layer to read
    return { name, bytes, kind: "pdf", ...cut(text) };
  }

  if (e === "docx") {
    if (bytes.length > LIMITS.docxBytes) throw new AttachmentError("too-large", name, `${LIMITS.docxBytes / 1_000_000} MB`);
    let text: string;
    try { text = await docxToText(bytes); } catch { throw new AttachmentError("unreadable", name); }
    if (!text.trim()) throw new AttachmentError("unreadable", name);
    return { name, bytes, kind: "docx", ...cut(text) };
  }

  if (bytes.length > LIMITS.textBytes) throw new AttachmentError("too-large", name, `${LIMITS.textBytes / 1_000_000} MB`);
  const text = decodeText(bytes);
  if (text === null) throw new AttachmentError("unsupported", name);
  return { name, bytes, kind: "text", ...cut(text) };
}
