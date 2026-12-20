import { GITHUB_URL, RAW_URL } from "./config";
import { kvGet, kvSet } from "./catalog";
import { getPackage, type PkgSpec } from "./store";
import { gunzip, untar } from "./tar";

export type DocKind = "readme" | "license";
export interface DocResult {
  text: string | null;
  source: "installed" | "cache" | "network" | "none";
  /** Why there is no text. */
  problem?: "offline" | "missing" | "failed";
}

const NAMES: Record<DocKind, string[]> = {
  readme: ["README.md", "README.markdown", "README.txt", "README"],
  license: ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "LICENCE"],
};
const memory = new Map<string, DocResult>();
const keyOf = (s: Pick<PkgSpec, "name" | "version">, k: DocKind) => `doc:${s.name}:${s.version}:${k}`;

/** Where a document's relative links and images point to. */
export const docBase = (s: Pick<PkgSpec, "name" | "version">) => ({
  raw: `${RAW_URL}/${s.name}/${s.version}/`,
  page: `${GITHUB_URL}/${s.name}/${s.version}/`,
});

async function fromArchive(spec: PkgSpec, kind: DocKind): Promise<string | null> {
  const rec = await getPackage(spec);
  if (!rec) return null;
  const wanted = NAMES[kind].map((n) => n.toLowerCase());
  const dec = new TextDecoder();
  let best: { rank: number; text: string } | null = null;
  for (const f of untar(await gunzip(rec.data))) {
    const base = f.path.replace(/^\.\//, "");
    if (base.includes("/")) continue; // only files at the package root
    const rank = wanted.indexOf(base.toLowerCase());
    if (rank >= 0 && (!best || rank < best.rank)) best = { rank, text: dec.decode(f.data) };
  }
  return best?.text ?? null;
}

/**
 * README or LICENSE of a package version. Installed packages are read from the stored archive (works offline);
 * otherwise the file is fetched from GitHub and remembered for offline use.
 */
export async function loadDoc(spec: Pick<PkgSpec, "name" | "version">, kind: DocKind): Promise<DocResult> {
  const full: PkgSpec = { namespace: "preview", ...spec };
  const mk = keyOf(spec, kind);
  const hit = memory.get(mk);
  if (hit) return hit;
  const done = (r: DocResult) => { if (r.text !== null) memory.set(mk, r); return r; };

  try {
    const text = await fromArchive(full, kind);
    if (text !== null) return done({ text, source: "installed" });
  } catch { /* fall through to the network */ }

  try {
    const cached = await kvGet<string>(mk);
    if (typeof cached === "string") return done({ text: cached, source: "cache" });
  } catch { /* no cache */ }

  if (!navigator.onLine) return { text: null, source: "none", problem: "offline" };
  let sawError = false;
  for (const file of NAMES[kind].slice(0, 3)) {
    try {
      const res = await fetch(`${RAW_URL}/${spec.name}/${spec.version}/${file}`);
      if (res.ok) {
        const text = await res.text();
        void kvSet(mk, text).catch(() => undefined);
        return done({ text, source: "network" });
      }
      if (res.status !== 404) sawError = true;
    } catch { sawError = true; }
  }
  return { text: null, source: "none", problem: sawError ? "failed" : "missing" };
}
