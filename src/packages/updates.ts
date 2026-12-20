import type { CatalogEntry } from "./catalog";
import { cmpVersion } from "./manager";
import { isManual } from "./manager";
import { specKey, type PkgMeta } from "./store";

/**
 * Packages the person installed for which the catalog has a newer version that is not installed yet.
 * Keyed by the installed record's key. Cached (auto) packages are not listed: documents pin their own versions.
 */
export function pendingUpdates(records: PkgMeta[], byName: Map<string, CatalogEntry>): Map<string, CatalogEntry> {
  const have = new Set(records.map((r) => r.key));
  const out = new Map<string, CatalogEntry>();
  for (const r of records) {
    if (!isManual(r) || r.spec.namespace !== "preview") continue;
    const latest = byName.get(r.spec.name);
    if (!latest || cmpVersion(latest.version, r.spec.version) <= 0) continue;
    if (have.has(specKey({ namespace: "preview", name: latest.name, version: latest.version }))) continue;
    out.set(r.key, latest);
  }
  return out;
}
