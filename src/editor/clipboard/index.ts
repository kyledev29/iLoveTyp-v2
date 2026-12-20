import type { FmtLang } from "../format";
import { attachImages, imageSources, isRich, stripMarks, type Block, type Mark } from "./ir";
import { parseHtml } from "./parse";
import { sanitizeHtml } from "./sanitize";
import { blocksMd, inlineMd } from "./markdown";
import { blocksTyp, inlineTyp } from "./typst";

export { fetchImages } from "./images";

export interface PasteContext {
  /** The text just before and after the place the paste goes to (a few dozen characters are enough). */
  before: string;
  after: string;
}

export interface Converted {
  text: string;
  /** Block-level content (table, heading, list, a lone image …): it goes on lines of its own. Otherwise it is text for the cursor. */
  block: boolean;
  /** For block content that is only text and images: the same on a single line, for use inside `*…*` and `_…_`. */
  flat?: string;
}

/** Clipboard HTML that is worth converting, read but not yet rendered. */
export interface Prepared {
  blocks: Block[];
  /** The pictures in it (http(s) and data: addresses), which the editor may fetch and store before rendering. */
  images: string[];
  /** The pictures embedded as data: URIs, by the short stand-in address used for them in `blocks` and `images`. */
  inline: Map<string, string>;
}

/**
 * Limits. Clipboard HTML is mostly noise: embedded base64 pictures are taken out before parsing (see below), then
 * attributes and styles nobody reads are stripped (sanitize.ts). Only what is left counts against the limit.
 */
const MAX_RAW = 256_000_000;
const MAX_MARKUP = 24_000_000;

/** `data:image/…` addresses (base64 or not), however long. */
const DATA_IMAGE = /data:image\/[\w.+-]+(?:;[\w=.-]+)*,[^"'()>\s]+/gi;

/** Replaces every embedded picture with a short stand-in, so the parser and the DOM never carry megabytes of base64. */
function extractDataImages(html: string): { html: string; inline: Map<string, string> } {
  const inline = new Map<string, string>();
  const out = html.replace(DATA_IMAGE, (uri) => {
    const key = `data:image/x-pasted;id=${inline.size}`;
    inline.set(key, uri);
    return key;
  });
  return { html: out, inline };
}

/**
 * Reads the `text/html` of the clipboard. Null when it says nothing that plain text does not (a code editor's coloured
 * spans, a plain selection), so the ordinary text paste applies.
 */
export function prepareHtml(html: string): Prepared | null {
  if (!html || html.length > MAX_RAW) return null;
  try {
    const { html: noPictures, inline } = extractDataImages(html);
    const { html: markup, css } = sanitizeHtml(noPictures); // only what the converter reads is left, often a tenth of the size
    if (markup.length > MAX_MARKUP) return null;
    const blocks = parseHtml(markup, css);
    return blocks.length && isRich(blocks) ? { blocks, images: imageSources(blocks), inline } : null;
  } catch {
    return null;
  }
}

/**
 * Renders it as Typst or Markdown. `files` maps an image address to the path it was stored at (relative to the document);
 * an image missing from it is written as a link, or as its alt text.
 */
export function renderPrepared(p: Prepared, lang: FmtLang, ctx: PasteContext = { before: "", after: "" }, files?: ReadonlyMap<string, string>, inside: readonly Mark[] = []): Converted | null {
  try {
    const textOnly = p.blocks.every((b) => b.t === "p");
    // Inside `*…*` / `_…_` the marks they apply are left out of text that is pasted in: its own `*` would close them.
    const blocks = textOnly && inside.length ? structuredClone(p.blocks) : p.blocks;
    if (textOnly && inside.length) stripMarks(blocks, inside);
    if (files?.size) attachImages(blocks, files);
    const first = blocks[0];
    const loneImage = blocks.length === 1 && first.t === "p" && first.c.length === 1 && first.c[0].t === "img" && !!first.c[0].file;

    const ser = (c: Extract<Block, { t: "p" }>["c"], lineStart: boolean, prev: string, next: string) => {
      const base = { oneLine: false, lineStart, prev, next };
      return lang === "typst" ? inlineTyp(c, base) : inlineMd(c, { ...base, table: false });
    };
    const prev = ctx.before.slice(-1), next = ctx.after.slice(0, 1);

    if (blocks.length === 1 && first.t === "p" && !loneImage) {
      const text = ser(first.c, /(^|\n)[ \t]*$/.test(ctx.before), prev, next);
      return text ? { text, block: false } : null;
    }
    const text = lang === "typst" ? blocksTyp(blocks) : blocksMd(blocks);
    if (!text) return null;
    const flat = textOnly
      ? blocks.map((b, i) => ser((b as Extract<Block, { t: "p" }>).c, false, i === 0 ? prev : "", i === blocks.length - 1 ? next : "")).filter(Boolean).join(" ")
      : undefined;
    return { text, block: true, flat };
  } catch {
    return null;
  }
}

/** Synchronous conversion, without fetching pictures. */
export function htmlToMarkup(html: string, lang: FmtLang, ctx?: PasteContext): Converted | null {
  const p = prepareHtml(html);
  return p ? renderPrepared(p, lang, ctx) : null;
}
