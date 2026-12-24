/**
 * Pictures cost tokens by their size, so a big picture is scaled down before the model sees it (browser only).
 * Returns null when the original should be used as it is (small enough, or this environment cannot resize).
 */
export async function resizeImage(bytes: Uint8Array, mediaType: string, maxSide = 1568): Promise<{ bytes: Uint8Array; mediaType: string; note: string } | null> {
  if (typeof createImageBitmap === "undefined" || typeof OffscreenCanvas === "undefined") return null;
  try {
    const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: mediaType }));
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    if (scale === 1 && bytes.length <= 1_500_000) { bmp.close(); return null; }
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
    const note = scale < 1 ? `scaled from ${bmp.width}×${bmp.height} to ${w}×${h}` : "recompressed";
    bmp.close();
    const type = mediaType === "image/png" ? "image/png" : "image/jpeg";
    const out = new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.85 })).arrayBuffer());
    return out.length < bytes.length ? { bytes: out, mediaType: type, note } : null;
  } catch { return null; }
}
