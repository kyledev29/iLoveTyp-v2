/** Routes of the package manager. They live in the hash, like the rest of the app: #/packages/browse?q=chart */
export const PKG = "/packages";

export function parseRoute(route: string) {
  const [rawPath, qs = ""] = route.split("?");
  const path = rawPath.replace(/\/+$/, "") || "/";
  return { path, sub: path.slice(PKG.length) || "/", params: new URLSearchParams(qs) };
}

type Params = Record<string, string | undefined>;
/** Route string (no leading #), e.g. "/packages/browse?cat=text". */
export function pkgPath(sub = "", params?: Params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v) qs.set(k, v);
  const s = qs.toString();
  return `${PKG}${sub}${s ? `?${s}` : ""}`;
}
/** Value for an <a href>. */
export const pkgHref = (sub = "", params?: Params) => `#${pkgPath(sub, params)}`;
/** Changes the URL without adding a history entry (filters, search text). */
export const replaceRoute = (path: string) => { history.replaceState(null, "", `#${path}`); dispatchEvent(new HashChangeEvent("hashchange")); };
