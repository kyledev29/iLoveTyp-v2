/**
 * Links inside the rendered Typst preview. typst.ts emits them as plain `<a href="…">` elements, so the browser would resolve
 * a project path such as `assets/x.zip` against the app's own URL (https://host/assets/x.zip) and land on a 404 / the dashboard.
 * Every click is classified here instead, and the editor decides what to do with it.
 */
export type LinkTarget =
  | { kind: "file"; path: string }                         // a file of this project
  | { kind: "external"; url: string }                      // http(s), mailto, tel
  | { kind: "page"; page: number; x: number; y: number }   // a jump inside the document (#link(<label>), outline entries…)
  | { kind: "none" };                                      // anything else: swallow the click

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const EXTERNAL = /^(https?|mailto|tel):/i;
const LOCATION = /handleTypstLocation\(\s*this\s*,\s*(\d+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/;

/** Value of the href of the link a click landed on, or null when the click was not on a link. */
export function linkHref(target: EventTarget | null): string | null {
  const a = target instanceof Element ? target.closest("a") : null;
  if (!a) return null;
  return a.getAttribute("href") ?? a.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? a.getAttribute("xlink:href") ?? "";
}

/** Joins and normalises a path; null when it climbs out of the project root. */
function normalize(path: string): string | null {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") { if (!out.length) return null; out.pop(); } else out.push(part);
  }
  return out.length ? out.join("/") : null;
}

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/**
 * @param href   the raw href of the clicked link
 * @param from   the entry file being previewed (relative links are tried from the project root first, which is what the
 *               editor inserts, then from this file's folder)
 * @param exists tells whether a project file exists
 */
export function classifyLink(href: string, from: string, exists: (path: string) => boolean): LinkTarget {
  const raw = href.trim();
  const loc = LOCATION.exec(raw);
  if (loc) return { kind: "page", page: Number(loc[1]), x: Number(loc[2]), y: Number(loc[3]) };
  if (!raw || raw.startsWith("#") || raw.startsWith("@typst:")) return { kind: "none" };
  if (EXTERNAL.test(raw)) return { kind: "external", url: raw };
  if (SCHEME.test(raw) || raw.startsWith("//")) return { kind: "none" }; // javascript:, data:, file: …

  let path = raw.replace(/[?#].*$/, "");
  try { path = decodeURIComponent(path); } catch { /* keep as written */ }
  const candidates = path.startsWith("/")
    ? [normalize(path)]
    : [normalize(path), normalize(`${dirOf(from)}/${path}`)];
  for (const c of candidates) if (c && exists(c)) return { kind: "file", path: c };
  return { kind: "none" };
}
