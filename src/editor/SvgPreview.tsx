import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";

type Check = { ok: true } | { ok: false; empty: boolean; message: string };

/** Is this a well-formed SVG document? (An <img> would only say "broken image", not why.) */
function check(source: string): Check {
  if (!source.trim()) return { ok: false, empty: true, message: "" };
  const doc = new DOMParser().parseFromString(source, "image/svg+xml");
  const err = doc.querySelector("parsererror");
  if (err) {
    // Browsers word this differently; the first meaningful line is the useful one.
    const line = (err.textContent ?? "").split("\n").map((l) => l.trim()).find((l) => l && !/^this page contains the following errors/i.test(l)) ?? "";
    return { ok: false, empty: false, message: line.replace(/^error on line/i, "line").slice(0, 160) };
  }
  if (doc.documentElement.localName !== "svg") return { ok: false, empty: false, message: "the root element must be <svg>" };
  return { ok: true };
}

/**
 * Live preview of the SVG being edited. While the text is not valid (mid-typing) the last good drawing stays on screen
 * with the problem shown underneath, instead of flickering to a broken image.
 */
export function SvgPreview({ source, zoom }: { source: string; zoom: number }) {
  const { t } = useI18n();
  const result = useMemo(() => check(source), [source]);
  const [shown, setShown] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState({ w: 0, h: 0 });

  useEffect(() => { if (result.ok) setShown(source); }, [result, source]);
  useEffect(() => {
    if (!shown) { setUrl(null); return; }
    const u = URL.createObjectURL(new Blob([shown], { type: "image/svg+xml" })); // an <img> never runs scripts or loads external files
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [shown]);

  const fit = zoom === 1 || !natural.w;
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 overflow-auto p-4">
        {url ? (
          <img key={url} src={url} alt="" onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            style={fit ? { maxWidth: "100%", maxHeight: "100%" } : { width: natural.w * zoom, maxWidth: "none", flexShrink: 0 }}
            className="m-auto border border-line bg-white shadow-sm" />
        ) : (
          <p className="m-auto text-sm text-muted">{result.ok ? "" : result.empty ? t("editor.svg.empty") : t("editor.svg.invalid", { message: result.message })}</p>
        )}
      </div>
      {url && !result.ok && !result.empty && (
        <p role="alert" className="shrink-0 border-t border-line bg-surface px-3 py-1.5 text-sm text-danger">{t("editor.svg.invalid", { message: result.message })}</p>
      )}
    </div>
  );
}
