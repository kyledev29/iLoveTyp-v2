/**
 * Images found in pasted HTML. Typst cannot load a picture from the web, so each one is fetched here and stored in the
 * project by the editor. Whatever cannot be fetched (the site refuses cross-origin requests, a timeout, not an image …)
 * is simply absent from the result, and the markup keeps a link or the alt text for it.
 */
export interface FetchOpts {
  timeoutMs?: number; maxBytes?: number; maxImages?: number;
  /** Stand-in address → the real data: URI it stands for (pictures embedded in the pasted HTML). */
  inline?: ReadonlyMap<string, string>;
}

/** Recognises the image formats by their first bytes, since servers and data URLs are often wrong about the type. */
function sniff(b: Uint8Array): string | null {
  const at = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (at(0, "GIF8")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(0, "BM") && b.length > 30) return "image/bmp";
  const head = new TextDecoder().decode(b.subarray(0, 512)).replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

function nameOf(src: string): string {
  if (src.startsWith("data:")) return "image";
  try {
    const last = new URL(src).pathname.split("/").filter(Boolean).pop() ?? "";
    return decodeURIComponent(last) || "image";
  } catch { return "image"; }
}

export async function fetchImages(srcs: string[], o: FetchOpts = {}): Promise<Map<string, File>> {
  const timeoutMs = o.timeoutMs ?? 6000, maxBytes = o.maxBytes ?? 25 * 1024 * 1024, max = o.maxImages ?? 40;
  const out = new Map<string, File>();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  const one = async (src: string) => {
    try {
      const res = await fetch(o.inline?.get(src) ?? src, { signal: ctrl.signal, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!res.ok) return;
      if (Number(res.headers.get("content-length")) > maxBytes) return;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.length || bytes.length > maxBytes) return;
      const sniffed = sniff(bytes);
      // Formats without a signature here (AVIF, TIFF, ICO …) are taken on the server's word, unless the body is clearly a web page.
      if (!sniffed && /^\s*</.test(new TextDecoder().decode(bytes.subarray(0, 64)))) return;
      const type = sniffed ?? (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!type.startsWith("image/")) return;
      out.set(src, new File([bytes], nameOf(src), { type }));
    } catch { /* blocked by CORS, offline, aborted: the caller falls back */ }
  };

  const queue = srcs.slice(0, max);
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (let s = queue.shift(); s !== undefined; s = queue.shift()) await one(s);
  }));
  clearTimeout(timer);
  return out;
}
