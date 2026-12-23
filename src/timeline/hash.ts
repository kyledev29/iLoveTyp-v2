import type { FileData } from "./types";

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const bytesOf = (d: FileData): Uint8Array => (typeof d === "string" ? new TextEncoder().encode(d) : d);
export const byteLength = (d: FileData) => (typeof d === "string" ? new TextEncoder().encode(d).length : d.byteLength);

/** SHA-256 of a file's content. A text file and the same text as bytes have the same hash. */
export async function hashData(d: FileData): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", bytesOf(d) as BufferSource));
}
