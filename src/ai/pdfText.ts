/** Text layer of a PDF (pdf.js and its worker load on first use, like the PDF viewer). Scanned pages give no text. */
export async function pdfToText(bytes: Uint8Array, maxPages: number): Promise<string> {
  const [lib, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  const task = lib.getDocument({ data: bytes.slice() });
  const pdf = await task.promise; // pdf.js takes ownership of the buffer, so it gets a copy
  try {
    const out: string[] = [];
    for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let line = "";
      for (const item of content.items) if ("str" in item) line += item.str + (item.hasEOL ? "\n" : " ");
      out.push(`--- page ${n} ---\n${line.trim()}`);
    }
    if (pdf.numPages > maxPages) out.push(`(only the first ${maxPages} of ${pdf.numPages} pages)`);
    return out.join("\n\n");
  } finally { await task.destroy(); }
}
