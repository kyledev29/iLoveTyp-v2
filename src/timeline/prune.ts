import type { Limits, SnapNode } from "./types";

/** Bytes of the distinct contents the snapshots refer to (a blob shared by many snapshots counts once). */
export function storedBytes(nodes: SnapNode[]): number {
  const sizes = new Map<string, number>();
  for (const n of nodes) for (const [h, s] of Object.entries(n.sizes)) sizes.set(h, s);
  let sum = 0;
  for (const s of sizes.values()) sum += s;
  return sum;
}

/**
 * Which snapshots to delete to get back under the limits, oldest first.
 * The current one, pinned or named ones, and `keep` are never deleted. Snapshots in the middle of a history go before
 * the ends of branches, because every snapshot is complete by itself and deleting a middle one only shortens the path.
 */
export function planPrune(nodes: SnapNode[], headId: string | null, limits: Limits, keep: readonly string[] = []): string[] {
  let left = [...nodes];
  const out: string[] = [];
  const protectedIds = new Set([headId, ...keep]);
  while (left.length > Math.max(1, limits.maxNodes) || storedBytes(left) > limits.maxBytes) {
    const hasChild = new Set(left.flatMap((n) => (n.parentId ? [n.parentId] : [])));
    const free = left.filter((n) => !n.pinned && !n.name && !protectedIds.has(n.id));
    if (!free.length) break;
    const byAge = (a: SnapNode, b: SnapNode) => a.at - b.at;
    const pick = free.filter((n) => hasChild.has(n.id)).sort(byAge)[0] ?? free.sort(byAge)[0];
    out.push(pick.id);
    left = left.filter((n) => n.id !== pick.id);
  }
  return out;
}

/** The snapshots that remain after deleting `ids`: their children are attached to the deleted node's parent. `changed` are the ones that moved. */
export function applyPrune(nodes: SnapNode[], ids: readonly string[]): { survivors: SnapNode[]; changed: SnapNode[] } {
  const gone = new Set(ids);
  const parentOf = new Map(nodes.map((n) => [n.id, n.parentId]));
  const up = (p: string | null): string | null => { let x = p; while (x && gone.has(x)) x = parentOf.get(x) ?? null; return x; };
  const survivors: SnapNode[] = [], changed: SnapNode[] = [];
  for (const n of nodes) {
    if (gone.has(n.id)) continue;
    const parentId = up(n.parentId);
    if (parentId !== n.parentId) { const moved = { ...n, parentId }; survivors.push(moved); changed.push(moved); } else survivors.push(n);
  }
  return { survivors, changed };
}
