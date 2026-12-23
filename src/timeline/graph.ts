import type { SnapNode } from "./types";

/** One line of the timeline drawing. Lanes are columns: a node sits in one, and lines of other branches pass beside it. */
export interface GraphRow {
  node: SnapNode;
  lane: number;
  /** Lanes whose line runs straight through this row (other branches waiting for an older node). */
  through: number[];
  /** Other lanes that end at this node: branches that started from it. */
  joins: number[];
  /** A line arrives from above in the node's own lane (it has a child). A branch tip has none. */
  up: boolean;
  /** The node's line continues below it, to its parent. */
  down: boolean;
}
export interface Graph { rows: GraphRow[]; lanes: number }

/**
 * Lays the snapshot tree out like a commit graph: newest first, a node always below its children.
 * Every branch tip starts a lane; the lane runs down to the node's parent; branches meet at the node they started from.
 */
export function layoutGraph(nodes: SnapNode[]): Graph {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const waitingChildren = new Map(nodes.map((n) => [n.id, 0]));
  for (const n of nodes) if (n.parentId && byId.has(n.parentId)) waitingChildren.set(n.parentId, waitingChildren.get(n.parentId)! + 1);

  // Newest first among the nodes whose children are all placed.
  const ready = nodes.filter((n) => waitingChildren.get(n.id) === 0);
  const order: SnapNode[] = [];
  while (ready.length) {
    ready.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
    const n = ready.shift()!;
    order.push(n);
    const p = n.parentId ? byId.get(n.parentId) : undefined;
    if (p) { const left = waitingChildren.get(p.id)! - 1; waitingChildren.set(p.id, left); if (left === 0) ready.push(p); }
  }

  const lanes: (string | null)[] = []; // lane -> id of the node whose line it is drawing towards
  const rows: GraphRow[] = [];
  let width = 0;
  for (const node of order) {
    const waiting = lanes.flatMap((id, i) => (id === node.id ? [i] : []));
    let lane = waiting[0];
    if (lane === undefined) { lane = lanes.indexOf(null); if (lane === -1) lane = lanes.length; }
    const joins = waiting.slice(1);
    const through = lanes.flatMap((id, i) => (id !== null && !waiting.includes(i) ? [i] : []));
    for (const j of joins) lanes[j] = null;
    const parent = node.parentId && byId.has(node.parentId) ? node.parentId : null;
    lanes[lane] = parent;
    rows.push({ node, lane, through, joins, up: waiting.length > 0, down: parent !== null });
    width = Math.max(width, lane + 1, ...through.map((x) => x + 1), ...joins.map((x) => x + 1));
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
  }
  return { rows, lanes: width };
}
