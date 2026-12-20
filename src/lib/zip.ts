import { BlobWriter, Uint8ArrayReader, ZipWriter, configure } from "@zip.js/zip.js";

// Everything runs on the page itself: no worker script and no wasm file are fetched,
// so exporting keeps working offline (the library is part of the cached app bundle).
configure({ useWebWorkers: false, useCompressionStream: true });

export interface ZipEntry {
  /** Forward slashes. A trailing "/" (or no `data`) makes it a folder entry. */
  path: string;
  data?: Uint8Array;
  modified?: Date;
  /** Skip compression, for data that is already compressed. */
  store?: boolean;
}

/** Formats whose bytes are already compressed: deflating them again only wastes time. */
const ALREADY_COMPRESSED = /\.(png|jpe?g|gif|webp|avif|zip|gz|bz2|xz|7z|rar|pdf|woff2?|mp3|mp4|m4a|mov|webm|ogg|docx|xlsx|pptx)$/i;

/**
 * Builds a ZIP archive. ZIP64 is used automatically, so there is no limit of 4 GiB or 65,535 files.
 * @param level deflate level 1 (fastest) to 9 (smallest); already-compressed files are stored.
 */
export async function createZip(entries: ZipEntry[], onProgress?: (done: number, total: number) => void, level = 6): Promise<Blob> {
  const writer = new ZipWriter(new BlobWriter("application/zip"));
  try {
    for (const [i, e] of entries.entries()) {
      const dir = e.data === undefined || e.path.endsWith("/");
      const lastModDate = e.modified ?? new Date();
      if (dir) await writer.add(e.path.replace(/\/+$/, ""), undefined, { directory: true, lastModDate });
      else {
        const packed = e.store || ALREADY_COMPRESSED.test(e.path) || e.data!.length < 64;
        await writer.add(e.path, new Uint8ArrayReader(e.data!), { level: packed ? 0 : level, lastModDate });
      }
      onProgress?.(i + 1, entries.length);
    }
    return await writer.close();
  } catch (err) {
    await writer.close().catch(() => undefined);
    throw err;
  }
}
