import type { PackageRegistry, PackageResolveContext, PackageSpec } from "@myriaddreamin/typst.ts/internal.types";
import { MemoryAccessModel } from "@myriaddreamin/typst.ts/fs/memory";
import { getPackage, patchPackage, putPackage, specKey, type PkgSpec } from "./store";
import { importsInside, scanImports } from "./deps";
import { downloadTarball } from "./download";

export { scanImports };

/** Synchronous registry backed by tarballs that were loaded ahead of compilation. */
export class OfflineRegistry implements PackageRegistry {
  readonly am = new MemoryAccessModel();
  private data = new Map<string, Uint8Array>();
  private extracted = new Set<string>();
  /** Packages imported by each loaded package, so we gunzip each archive only once. */
  readonly deps = new Map<string, PkgSpec[]>();

  has(spec: PkgSpec) { return this.data.has(specKey(spec)); }
  add(spec: PkgSpec, data: Uint8Array, deps: PkgSpec[]) {
    this.data.set(specKey(spec), data);
    this.deps.set(specKey(spec), deps);
  }

  resolve(spec: PackageSpec, ctx: PackageResolveContext): string | undefined {
    const key = specKey(spec);
    const data = this.data.get(key);
    if (!data) return undefined;
    const dir = `/@memory/packages/${spec.namespace}/${spec.name}/${spec.version}`;
    if (!this.extracted.has(key)) {
      ctx.untar(data, (p, d, mtime) => this.am.insertFile(`${dir}/${p}`, d, new Date(mtime)));
      this.extracted.add(key);
    }
    return dir;
  }
}

export interface MissingPackage {
  spec: PkgSpec;
  reason: "offline" | "download-failed" | "not-installed";
}
export interface PreflightResult {
  missing: MissingPackage[];
  downloaded: PkgSpec[];
}

/**
 * Makes sure every package imported (directly or transitively) is loaded into the
 * registry. Reads the local store first; downloads from the official registry only
 * when online, and caches the result so the next compile works offline.
 */
export async function ensurePackages(sources: string[], registry: OfflineRegistry): Promise<PreflightResult> {
  const queue = sources.flatMap(scanImports);
  const seen = new Set<string>();
  const result: PreflightResult = { missing: [], downloaded: [] };

  while (queue.length) {
    const spec = queue.pop()!;
    const key = specKey(spec);
    if (seen.has(key)) continue;
    seen.add(key);

    if (registry.has(spec)) { queue.push(...(registry.deps.get(key) ?? [])); continue; }

    const stored = await getPackage(spec);
    let data = stored?.data;
    let fresh = false;
    if (!data) {
      if (spec.namespace !== "preview") { result.missing.push({ spec, reason: "not-installed" }); continue; }
      if (!navigator.onLine) { result.missing.push({ spec, reason: "offline" }); continue; }
      try {
        data = await downloadTarball(spec);
        fresh = true;
      } catch {
        result.missing.push({ spec, reason: "download-failed" });
        continue;
      }
    }
    let deps: PkgSpec[] = stored?.deps ?? [];
    let known = !!stored?.deps;
    if (!known) {
      try { deps = await importsInside(data); known = true; } catch { /* corrupt archive: typst reports it */ }
    }
    // Packages fetched here because a document imports them are "auto": cached, not installed by the person.
    if (fresh) { await putPackage(spec, data, { origin: "auto", deps: known ? deps : undefined }); result.downloaded.push(spec); }
    else if (stored && known && !stored.deps) await patchPackage(spec, { deps });
    registry.add(spec, data, deps);
    queue.push(...deps);
  }
  return result;
}
