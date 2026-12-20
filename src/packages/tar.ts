export async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const dec = new TextDecoder();
const field = (h: Uint8Array, from: number, len: number) => {
  const s = h.subarray(from, from + len);
  const end = s.indexOf(0);
  return dec.decode(end < 0 ? s : s.subarray(0, end));
};

/** Minimal ustar reader: yields regular files only. */
export function* untar(buf: Uint8Array): Generator<{ path: string; data: Uint8Array }> {
  let off = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const name = field(h, 0, 100);
    const prefix = field(h, 345, 155);
    const size = parseInt(field(h, 124, 12).trim() || "0", 8);
    const type = h[156];
    off += 512;
    if (type === 0x30 || type === 0) yield { path: prefix ? `${prefix}/${name}` : name, data: buf.subarray(off, off + size) };
    off += Math.ceil(size / 512) * 512;
  }
}
