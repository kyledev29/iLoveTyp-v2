import type { PkgSpec } from "./store";
import { gunzip, untar } from "./tar";

const IMPORT_RE = /"@([a-z0-9_-]+)\/([a-z0-9_-]+):(\d+\.\d+\.\d+)"/gi;

/** Finds every `"@namespace/name:1.2.3"` in Typst source. */
export function scanImports(src: string): PkgSpec[] {
  const out: PkgSpec[] = [];
  for (const m of src.matchAll(IMPORT_RE)) out.push({ namespace: m[1], name: m[2], version: m[3] });
  return out;
}

/** Packages imported by the `.typ` files of a `.tar.gz` package archive. */
export async function importsInside(tar: Uint8Array): Promise<PkgSpec[]> {
  const out: PkgSpec[] = [];
  const dec = new TextDecoder();
  for (const f of untar(await gunzip(tar))) if (f.path.endsWith(".typ")) out.push(...scanImports(dec.decode(f.data)));
  const seen = new Set<string>();
  return out.filter((s) => { const k = `${s.namespace}/${s.name}:${s.version}`; return !seen.has(k) && seen.add(k); });
}
