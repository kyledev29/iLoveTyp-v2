/** Tests for the timeline (snapshots, branches, restore, pruning, graph).   Run: npm run test:timeline */
import { diffManifests, sameManifest } from "../src/timeline/diff.ts";
import { layoutGraph } from "../src/timeline/graph.ts";
import { applyPrune, planPrune, storedBytes } from "../src/timeline/prune.ts";
import { formatAgo } from "../src/timeline/format.ts";
import { hashData } from "../src/timeline/hash.ts";
import { MemoryStorage } from "../src/timeline/storage.ts";
import { Timeline } from "../src/timeline/controller.ts";
import { handoffAfter, handoffBefore, setHandoffHandler } from "../src/timeline/handoff.ts";
import type { FileData, Limits, SnapNode, TimelineHost } from "../src/timeline/types.ts";

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => { if (!cond) { failed++; console.log(`  ✗ ${name}`, extra ?? ""); } else console.log("  ✓ " + name); };
const eq = (name: string, got: unknown, want: unknown) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);

const node = (id: string, parentId: string | null, at: number, extra: Partial<SnapNode> = {}): SnapNode => ({
  id, projectId: "p", parentId, at, kind: "user", author: "user", summary: "", detail: "", manifest: {}, sizes: {}, stats: { files: 0, added: 0, removed: 0 }, pinned: false, name: "", ...extra,
});

console.log("hash and manifests");
{
  eq("sha-256 of 'abc'", await hashData("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  eq("text and its bytes hash alike", await hashData("héllo"), await hashData(new TextEncoder().encode("héllo")));
  eq("diff", diffManifests({ a: "1", b: "2", c: "3" }, { a: "1", b: "9", d: "4" }), { added: ["d"], modified: ["b"], deleted: ["c"] });
  eq("diff from nothing", diffManifests(null, { x: "1" }).added, ["x"]);
  ok("same manifest", sameManifest({ a: "1" }, { a: "1" }) && !sameManifest({ a: "1" }, { a: "2" }) && !sameManifest({ a: "1" }, { a: "1", b: "2" }));
  const now = 1_700_000_000_000;
  eq("relative time", [formatAgo(now - 10_000, now, "en"), formatAgo(now - 5 * 60_000, now, "en"), formatAgo(now - 3 * 3600_000, now, "en"), formatAgo(now - 86400_000, now, "en")], ["now", "5 minutes ago", "3 hours ago", "yesterday"]);
}

console.log("graph");
{
  const chain = layoutGraph([node("a", null, 1), node("b", "a", 2), node("c", "b", 3)]);
  eq("a chain is one lane, newest first", [chain.rows.map((r) => r.node.id), chain.rows.map((r) => r.lane), chain.lanes], [["c", "b", "a"], [0, 0, 0], 1]);
  eq("the root has no line below it, the tip none above", [chain.rows.map((r) => r.down), chain.rows.map((r) => r.up)], [[true, true, false], [false, true, true]]);
  const fork = layoutGraph([node("p", null, 1), node("a", "p", 2), node("b", "p", 3)]);
  eq("two children make two lanes that meet at the parent", fork.rows.map((r) => [r.node.id, r.lane, r.through, r.joins]), [["b", 0, [], []], ["a", 1, [0], []], ["p", 0, [], [1]]]);
  eq("fork width", fork.lanes, 2);
  const tree = layoutGraph([node("r", null, 1), node("a", "r", 2), node("b", "a", 3), node("c", "a", 4), node("d", "b", 5), node("e", "r", 6)]);
  ok("every node appears once, children before parents", tree.rows.length === 6 && tree.rows.every((row, i) => !tree.rows.slice(0, i).some((x) => x.node.id === row.node.parentId)) );
  ok("a node's children come above it", ["a", "b", "c", "d", "e"].every((id) => tree.rows.findIndex((x) => x.node.id === id) < tree.rows.findIndex((x) => x.node.id === (id === "e" || id === "a" ? "r" : id === "d" ? "b" : "a"))));
  const forest = layoutGraph([node("x", null, 1), node("y", null, 2)]);
  eq("separate roots", [forest.rows.map((r) => r.node.id), forest.lanes], [["y", "x"], 1]);
  eq("empty", layoutGraph([]), { rows: [], lanes: 0 });
  const tie = layoutGraph([node("a", null, 5), node("b", "a", 5)]);
  eq("equal times still put the child first", tie.rows.map((r) => r.node.id), ["b", "a"]);
}

console.log("pruning");
{
  const sized = (id: string, parent: string | null, at: number, hashes: Record<string, number>, extra: Partial<SnapNode> = {}) => node(id, parent, at, { manifest: Object.fromEntries(Object.keys(hashes).map((h, i) => [`f${i}`, h])), sizes: hashes, ...extra });
  const chain = [sized("a", null, 1, { h1: 10 }), sized("b", "a", 2, { h1: 10, h2: 20 }), sized("c", "b", 3, { h2: 20, h3: 30 }), sized("d", "c", 4, { h3: 30 })];
  eq("bytes count shared content once", storedBytes(chain), 60);
  eq("under the limits: nothing", planPrune(chain, "d", { maxNodes: 10, maxBytes: 1000 }), []);
  eq("by count: the oldest middle ones go, never the current one", planPrune(chain, "d", { maxNodes: 2, maxBytes: 1000 }), ["a", "b"]);
  eq("by size", planPrune(chain, "d", { maxNodes: 10, maxBytes: 30 }), ["a", "b", "c"]);
  eq("pinned and named are kept", planPrune([...chain.slice(0, 3).map((n, i) => (i === 0 ? { ...n, pinned: true } : i === 1 ? { ...n, name: "v1" } : n)), chain[3]], "d", { maxNodes: 2, maxBytes: 1000 }), ["c"]);
  eq("protected ids are kept", planPrune(chain, "d", { maxNodes: 2, maxBytes: 1000 }, ["a"]), ["b", "c"]);
  const forked = [node("r", null, 1), node("a", "r", 2), node("b", "r", 3), node("c", "b", 4)];
  eq("middle nodes go before the ends of branches", planPrune(forked, "c", { maxNodes: 3, maxBytes: 1e9 }), ["r"]);
  ok("always keeps at least the current one", planPrune([node("only", null, 1, { sizes: { h: 999 }, manifest: { f: "h" } })], "only", { maxNodes: 1, maxBytes: 1 }).length === 0);
  const { survivors, changed } = applyPrune(forked, ["r", "b"]);
  eq("children are attached to the nearest survivor", survivors.map((n) => [n.id, n.parentId]), [["a", null], ["c", null]]);
  eq("only moved nodes are reported", changed.map((n) => n.id), ["a", "c"]);
  eq("a chain contracts", applyPrune(chain, ["b", "c"]).survivors.map((n) => [n.id, n.parentId]), [["a", null], ["d", "a"]]);
}

/* ---------- the controller ---------- */
function fakeHost(initial: Record<string, FileData>) {
  const files = new Map<string, FileData>(Object.entries(initial));
  const applied: { write: string[]; remove: string[] }[] = [];
  const host: TimelineHost = {
    readAll: () => new Map(files),
    apply: async ({ write, remove }) => { applied.push({ write: [...write.keys()].sort(), remove: [...remove].sort() }); for (const [p, d] of write) files.set(p, d); for (const p of remove) files.delete(p); },
  };
  return { host, files, applied };
}
const limits = (over: Partial<Limits> = {}) => () => ({ maxNodes: 100, maxBytes: 1e9, ...over });
let tick = 0, n = 0;
const clock = { now: () => 1000 + ++tick, id: () => `n${++n}` };
const make = (storage: MemoryStorage, host: TimelineHost, lim = limits()) => new Timeline("p", storage, host, lim, clock);

console.log("timeline: snapshots");
{
  const storage = new MemoryStorage();
  const h = fakeHost({ "main.typ": "= A\nline\n", "img.png": new Uint8Array([1, 2, 3]) });
  const tl = make(storage, h.host);
  await tl.load();
  let s = tl.getState();
  eq("a new project gets its first snapshot", [s.loaded, s.nodes.length, s.nodes[0].kind, s.nodes[0].author, s.headId === s.nodes[0].id, s.nodes[0].parentId], [true, 1, "init", "system", true, null]);
  eq("its stats count every file and text line", s.nodes[0].stats, { files: 2, added: 2, removed: 0 });
  eq("a snapshot is complete: it lists every file", Object.keys(s.nodes[0].manifest).sort(), ["img.png", "main.typ"]);

  eq("nothing changed: no snapshot", await tl.snapshot({ kind: "user", author: "user" }), null);
  eq("still one node", tl.getState().nodes.length, 1);

  h.files.set("main.typ", "= A\nline\nmore\nand more\n");
  tl.markDirty();
  ok("an edit marks the timeline dirty", tl.getState().dirty);
  const u = await tl.snapshot({ kind: "user", author: "user" });
  eq("the edit becomes a snapshot that grows from the first", [u?.kind, u?.parentId, u?.stats], ["user", s.nodes[0].id, { files: 1, added: 2, removed: 0 }]);
  ok("snapshotting clears the dirty mark", !tl.getState().dirty);

  h.files.set("main.typ", "= B\nline\n");
  h.files.set("notes.txt", "x\ny\nz\n");
  h.files.delete("img.png");
  const a = await tl.snapshot({ kind: "ai", author: "ai", summary: "  Renamed the title and added notes.  ", detail: "done" });
  eq("stats: modified, added and deleted files", a?.stats, { files: 3, added: 5, removed: 4 });
  eq("the AI's summary is kept (trimmed)", [a?.summary, a?.detail], ["Renamed the title and added notes.", "done"]);
  eq("the marker is at the newest snapshot", tl.getState().headId, a?.id);

  const blobs = await storage.listBlobHashes("p");
  ok("identical content is stored once", blobs.length === new Set(blobs).size && blobs.includes(await hashData(new Uint8Array([1, 2, 3]))), blobs.length);
}

console.log("timeline: restore and branches");
{
  const storage = new MemoryStorage();
  const h = fakeHost({ "main.typ": "v1\n", "keep.txt": "same\n" });
  const tl = make(storage, h.host);
  await tl.load();
  const v1 = tl.getState().headId!;
  h.files.set("main.typ", "v2\n"); h.files.set("extra.typ", "added\n");
  const v2 = (await tl.snapshot({ kind: "ai", author: "ai", summary: "v2" }))!;
  eq("two snapshots in a line", tl.getState().nodes.map((x) => x.parentId), [null, v1]);

  await tl.restore(v1);
  eq("restore moves the marker", tl.getState().headId, v1);
  eq("restore rewrites changed files and removes the ones that did not exist", [h.files.get("main.typ"), h.files.has("extra.typ"), h.files.get("keep.txt")], ["v1\n", false, "same\n"]);
  eq("only what differs is touched", h.applied.at(-1), { write: ["main.typ"], remove: ["extra.typ"] });
  eq("going back creates no node when nothing was edited", tl.getState().nodes.length, 2);

  h.files.set("main.typ", "v1 edited\n");
  const branch = (await tl.snapshot({ kind: "user", author: "user" }))!;
  eq("editing after going back starts a branch from there", [branch.parentId, tl.getState().nodes.filter((x) => x.parentId === v1).length], [v1, 2]);

  h.files.set("main.typ", "unsaved work\n");
  tl.markDirty();
  await tl.restore(v2.id);
  const saved = tl.getState().nodes.find((x) => x.kind === "restore")!;
  ok("edits are saved as a snapshot before restoring", !!saved && saved.parentId === branch.id);
  eq("then the project is at the older state", [tl.getState().headId, h.files.get("main.typ"), h.files.get("extra.typ")], [v2.id, "v2\n", "added\n"]);
  ok("and the unsaved work can be brought back", (await (async () => { await tl.restore(saved.id); return h.files.get("main.typ"); })()) === "unsaved work\n");

  let message = "";
  try { await tl.restore("nope"); } catch (e) { message = (e as Error).message; }
  ok("restoring an unknown snapshot fails clearly", message.includes("no longer exists"), message);
  await tl.restore(saved.id);
  eq("restoring the current snapshot does nothing", tl.getState().nodes.length, 4);
}

console.log("timeline: sessions");
{
  const storage = new MemoryStorage();
  const h = fakeHost({ "main.typ": "one\n" });
  const first = make(storage, h.host);
  await first.load();
  h.files.set("main.typ", "two\n"); // edited, then the tab was closed before any snapshot
  const second = make(storage, h.host);
  await second.load();
  const s = second.getState();
  eq("reopening finds the old history and records what changed meanwhile", [s.nodes.length, s.nodes.at(-1)!.kind, s.nodes.at(-1)!.parentId === s.nodes[0].id, s.headId === s.nodes.at(-1)!.id], [2, "session", true, true]);
  const third = make(storage, h.host);
  await third.load();
  eq("reopening unchanged adds nothing", third.getState().nodes.length, 2);
  await storage.setHead("p", "gone");
  const fourth = make(storage, h.host);
  await fourth.load();
  eq("a lost marker falls back to the newest snapshot", fourth.getState().headId, fourth.getState().nodes.at(-1)!.id);
}

console.log("timeline: limits, pins and cleanup");
{
  const storage = new MemoryStorage();
  const h = fakeHost({ "a.txt": "0\n" });
  const tl = make(storage, h.host, limits({ maxNodes: 3 }));
  await tl.load();
  const first = tl.getState().headId!;
  for (let i = 1; i <= 5; i++) { h.files.set("a.txt", `${i}\n`.repeat(i)); await tl.snapshot({ kind: "user", author: "user" }); }
  let s = tl.getState();
  eq("history is cut to the limit", s.nodes.length, 3);
  ok("the oldest went, the newest stays, the chain stays connected", !s.nodes.some((x) => x.id === first) && s.nodes.every((x) => x.parentId === null || s.nodes.some((y) => y.id === x.parentId)) && s.headId === s.nodes.at(-1)!.id, s.nodes.map((x) => x.parentId));
  const used = new Set(s.nodes.flatMap((x) => Object.values(x.manifest)));
  eq("contents nobody uses any more are deleted", (await storage.listBlobHashes("p")).every((x) => used.has(x)) && used.size === (await storage.listBlobHashes("p")).length, true);

  const keep = s.nodes[0].id;
  await tl.setPinned(keep, true);
  await tl.rename(s.nodes[1].id, "  Before the big change  ");
  s = tl.getState();
  eq("pin and name", [s.nodes[0].pinned, s.nodes[1].name], [true, "Before the big change"]);
  for (let i = 6; i <= 9; i++) { h.files.set("a.txt", `${i}\n`.repeat(i)); await tl.snapshot({ kind: "user", author: "user" }); }
  s = tl.getState();
  ok("pinned and named snapshots survive pruning", s.nodes.some((x) => x.id === keep) && s.nodes.some((x) => x.name === "Before the big change"), s.nodes.length);
  eq("the pinned one is persisted", (await storage.nodes("p")).find((x) => x.id === keep)?.pinned, true);

  const big = fakeHost({ "big.bin": new Uint8Array(1000) });
  const tl2 = make(new MemoryStorage(), big.host, limits({ maxBytes: 1500 }));
  await tl2.load();
  for (let i = 1; i <= 3; i++) { big.files.set("big.bin", new Uint8Array(1000).fill(i)); await tl2.snapshot({ kind: "user", author: "user" }); }
  eq("the size limit keeps only what fits (the current one always stays)", tl2.getState().nodes.length, 1);

  const gone = new MemoryStorage();
  const tl3 = make(gone, fakeHost({ "a.txt": "x" }).host);
  await tl3.load();
  await tl3.destroy();
  eq("deleting the project deletes its history", [(await gone.nodes("p")).length, await gone.head("p"), (await gone.listBlobHashes("p")).length], [0, null, 0]);
}

console.log("timeline: order and caching");
{
  const storage = new MemoryStorage();
  const h = fakeHost({ "a.txt": "0\n" });
  const tl = make(storage, h.host);
  await tl.load();
  h.files.set("a.txt", "1\n");
  const [x, y, z] = await Promise.all([tl.snapshot({ kind: "leave", author: "user" }), tl.snapshot({ kind: "ai", author: "ai" }), tl.snapshot({ kind: "user", author: "user" })]);
  eq("snapshots taken at the same moment run one after another: one wins, the rest see no change", [x?.kind, y, z], ["leave", null, null]);
  eq("the busy flag ends", tl.getState().busy, false);
  const events: boolean[] = [];
  tl.subscribe(() => events.push(tl.getState().busy));
  h.files.set("a.txt", "2\n");
  await tl.snapshot({ kind: "user", author: "user" });
  ok("subscribers hear about busy and idle", events.includes(true) && events.at(-1) === false, events);
}

console.log("handoff");
{
  const calls: string[] = [];
  await handoffBefore();
  setHandoffHandler({ before: async () => { calls.push("before"); }, after: async (i) => { calls.push(`after:${i.status}:${i.summary}`); } });
  await handoffBefore();
  await handoffAfter({ summary: "Did it", status: "done" });
  eq("calls reach the handler", calls, ["before", "after:done:Did it"]);
  setHandoffHandler({ before: async () => { throw new Error("storage broke"); }, after: async () => { throw new Error("storage broke"); } });
  let threw = false;
  try { await handoffBefore(); await handoffAfter({ summary: "", status: "done" }); } catch { threw = true; }
  ok("a failing history never stops the AI", !threw);
  setHandoffHandler(null);
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
