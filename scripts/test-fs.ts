/** Tests for the agent's file system: files and folders, the read-only history workspaces, fonts, pictures.   Run: npm run test:fs */
import type { ModelMessage, ToolSet } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { describeFonts, formatFonts } from "../src/ai/fonts.ts";
import { unifiedDiff } from "../src/ai/diffText.ts";
import { createHistoryMount, parseVPath, renderIndex } from "../src/ai/history.ts";
import { dropBinary } from "../src/ai/compact.ts";
import { runAgent } from "../src/ai/engine.ts";
import { previewFor } from "../src/ai/streaming.ts";
import { createTools } from "../src/ai/tools.ts";
import { trackWorkspace } from "../src/ai/tracked.ts";
import type { AgentServices, AgentWorkspace } from "../src/ai/types.ts";
import { MemoryStorage } from "../src/timeline/storage.ts";
import { Timeline } from "../src/timeline/controller.ts";
import type { FileData, SnapNode } from "../src/timeline/types.ts";

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => { if (!cond) { failed++; console.log(`  ✗ ${name}`, extra ?? ""); } else console.log("  ✓ " + name); };
const eq = (name: string, got: unknown, want: unknown) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);

/** A workspace that behaves like the editor's: any kind of file, folders (parents of files are folders), recursive delete. */
function fsWs(initial: Record<string, FileData>, dirs: string[] = []) {
  const files = new Map<string, FileData>(Object.entries(initial));
  const explicit = new Set(dirs);
  const parents = (p: string) => { const out: string[] = []; for (let i = p.indexOf("/"); i !== -1; i = p.indexOf("/", i + 1)) out.push(p.slice(0, i)); return out; };
  const under = (p: string, r: string) => p === r || p.startsWith(r + "/");
  const ws: AgentWorkspace = {
    files: () => [...files].map(([path, d]) => ({ path, size: typeof d === "string" ? d.length : d.byteLength, text: typeof d === "string" })),
    dirs: () => [...new Set([...explicit, ...[...files.keys()].flatMap(parents)])].sort(),
    readText: (p) => { const d = files.get(p); return typeof d === "string" ? d : null; },
    readData: (p) => files.get(p) ?? null,
    writeText: async (p, t) => { files.set(p, t); },
    writeData: async (p, d) => { files.set(p, d); },
    createDir: async (p) => { explicit.add(p); for (const q of parents(p)) explicit.add(q); },
    remove: async (p) => { for (const k of [...files.keys()]) if (under(k, p)) files.delete(k); for (const d of [...explicit]) if (under(d, p)) explicit.delete(d); },
    compile: async () => ({ problems: [], missing: [], ok: true }),
    entry: () => "main.typ", active: () => "main.typ",
  };
  return { ws, files, explicit };
}
const noServices: AgentServices = { searchPackages: async () => [], packageReadme: async () => null, packageFiles: async () => null, packageFile: async () => null };
const call = async (tools: ToolSet, name: string, input: unknown): Promise<string> => { const r = await (tools[name] as any).execute(input, { toolCallId: "t", messages: [] }); return typeof r === "string" ? r : JSON.stringify(r); };
const bytes = (...n: number[]) => new Uint8Array(n);

console.log("paths");
{
  eq("relative and /workspace mean the project", [parseVPath("main.typ"), parseVPath("/workspace/main.typ"), parseVPath("/workspace"), parseVPath("/main.typ")], [{ kind: "main", path: "main.typ" }, { kind: "main", path: "main.typ" }, { kind: "main", path: "" }, { kind: "main", path: "main.typ" }]);
  eq("the root, the map and snapshots", [parseVPath("/"), parseVPath("/timeline.json"), parseVPath("/workspace-9c1d2e3f/chapters/a.typ"), parseVPath("/workspace-9c1d2e3f"), parseVPath("/workspace-head/")], [{ kind: "root" }, { kind: "index" }, { kind: "snapshot", ref: "9c1d2e3f", rest: "chapters/a.typ" }, { kind: "snapshot", ref: "9c1d2e3f", rest: "" }, { kind: "snapshot", ref: "head", rest: "" }]);
  eq("escaping the workspace is refused", [parseVPath("../x"), parseVPath("/workspace-ab12cd34/../x"), parseVPath("a//b"), parseVPath("a\\b")].map((v) => "error" in v), [true, true, true, true]);
  eq("a folder named like a workspace is still the project without a leading slash", parseVPath("workspace-notes/a.typ"), { kind: "main", path: "workspace-notes/a.typ" });
  eq("streamed previews use the same rule", [previewFor("write_file", { path: "/workspace/n.typ", content: "a\nb" }, () => null), previewFor("write_file", { path: "/workspace-ab12cd34/n.typ", content: "a\nb" }, () => null)], [{ path: "n.typ", text: "a\n" }, null]);
}

console.log("files and folders");
{
  const { ws, files } = fsWs({ "main.typ": "= A\n", "chapters/one.typ": "1\n", "img/logo.png": bytes(1, 2, 3, 4) }, ["empty"]);
  const t = createTools({ ws, services: noServices, skills: [] });
  const all = await call(t, "list_files", {});
  ok("the listing has files, binary sizes and every folder, empty ones too", all.includes("Entry file: main.typ") && all.includes("chapters/\n") && all.includes("empty/") && all.includes("img/logo.png  (4 B, binary)") && all.includes("chapters/one.typ  (1 lines)"), all);
  eq("one folder", (await call(t, "list_files", { path: "chapters" })).split("\n"), ["chapters/one.typ  (1 lines)"]);
  eq("/workspace/ folder paths work too", (await call(t, "list_files", { path: "/workspace/img" })).split("\n"), ["img/logo.png  (4 B, binary)"]);
  ok("unknown folder", (await call(t, "list_files", { path: "nope" })).startsWith("Error:"));

  eq("create_dir", [await call(t, "create_dir", { path: "notes/deep" }), ws.dirs().includes("notes/deep")], ["OK: created folder notes/deep.", true]);
  eq("create_dir twice", await call(t, "create_dir", { path: "notes/deep" }), '"notes/deep" already exists.');
  ok("create_dir over a file or inside one", (await call(t, "create_dir", { path: "main.typ" })).startsWith("Error:") && (await call(t, "create_dir", { path: "main.typ/x" })).startsWith("Error:"));
  ok("write_file with an absolute workspace path", (await call(t, "write_file", { path: "/workspace/notes/a.typ", content: "x\n" })).startsWith("OK: created notes/a.typ") && files.get("notes/a.typ") === "x\n");
  ok("write_file inside a file or onto a folder is refused", (await call(t, "write_file", { path: "main.typ/x.typ", content: "" })).startsWith("Error:") && (await call(t, "write_file", { path: "chapters", content: "" })).startsWith("Error:"));
  ok("the project folder itself cannot be a target", (await call(t, "delete_path", { path: "/workspace" })).startsWith("Error:") && (await call(t, "write_file", { path: "/workspace", content: "x" })).startsWith("Error:"));

  eq("delete_path counts a folder's files", await call(t, "delete_path", { path: "chapters" }), "OK: deleted chapters (1 file).");
  eq("and removes it", [files.has("chapters/one.typ"), ws.dirs().includes("chapters")], [false, false]);
  ok("deleting the entry file says so", (await call(t, "delete_path", { path: "main.typ" })).includes("entry file"));
  ok("deleting nothing", (await call(t, "delete_path", { path: "ghost" })).startsWith("Error:"));
}

console.log("move and copy");
{
  const { ws, files } = fsWs({ "main.typ": "m\n", "src/a.typ": "a\n", "src/img/p.png": bytes(9, 8, 7), "other.typ": "o\n" }, ["src/empty"]);
  const t = createTools({ ws, services: noServices, skills: [] });
  eq("rename a file", [await call(t, "move_path", { from: "other.typ", to: "renamed.typ" }), files.has("other.typ"), files.get("renamed.typ")], ["OK: moved other.typ to renamed.typ (1 file). Links and imports that used the old path were NOT updated: search for \"other.typ\" and fix them.", false, "o\n"]);
  eq("move a folder: files (binary intact) and empty subfolders come along", [await call(t, "move_path", { from: "src", to: "lib" }), [...files.keys()].sort(), ws.dirs().includes("lib/empty"), ws.dirs().includes("src")], ["OK: moved src to lib (2 files). Links and imports that used the old path were NOT updated: search for \"src\" and fix them.", ["lib/a.typ", "lib/img/p.png", "main.typ", "renamed.typ"], true, false]);
  eq("the binary file is identical", Array.from(files.get("lib/img/p.png") as Uint8Array), [9, 8, 7]);
  eq("copy leaves the source", [await call(t, "copy_path", { from: "lib/img", to: "backup" }), files.has("lib/img/p.png"), Array.from(files.get("backup/p.png") as Uint8Array)], ["OK: copied lib/img to backup (1 file).", true, [9, 8, 7]]);
  ok("an existing destination is refused", (await call(t, "copy_path", { from: "main.typ", to: "renamed.typ" })).includes("already exists") && (await call(t, "move_path", { from: "main.typ", to: "lib" })).includes("already exists"));
  ok("a folder cannot go into itself", (await call(t, "move_path", { from: "lib", to: "lib/sub" })).includes("inside itself"));
  ok("same path, missing source, bad path", (await call(t, "move_path", { from: "main.typ", to: "main.typ" })).startsWith("Error:") && (await call(t, "move_path", { from: "ghost", to: "x" })).includes("does not exist") && (await call(t, "copy_path", { from: "main.typ", to: "../x" })).startsWith("Error:"));
  ok("a file is in the way", (await call(t, "copy_path", { from: "renamed.typ", to: "main.typ/inner.typ" })).includes("is a file"));
  eq("an empty folder can be moved", [(await call(t, "create_dir", { path: "hollow" })).startsWith("OK"), (await call(t, "move_path", { from: "hollow", to: "hollow2" })).startsWith("OK: moved"), ws.dirs().includes("hollow2"), ws.dirs().includes("hollow")], [true, true, true, false]);
}

console.log("undoing a run");
{
  const { ws, files } = fsWs({ "main.typ": "keep\n", "gone/a.typ": "a\n", "gone/p.png": bytes(5, 5), "mv.typ": "mv\n" }, ["gone/empty", "hollow"]);
  const tr = trackWorkspace(ws);
  const t = createTools({ ws: tr.ws, services: noServices, skills: [] });
  await call(t, "delete_path", { path: "gone" });
  await call(t, "delete_path", { path: "hollow" });
  await call(t, "move_path", { from: "mv.typ", to: "moved/mv.typ" });
  await call(t, "write_file", { path: "new/x.typ", content: "n\n" });
  await call(t, "create_dir", { path: "fresh/inner" });
  await tr.ws.writeData("pic.bin", bytes(1, 1));
  await call(t, "edit_file", { path: "main.typ", old_str: "keep", new_str: "changed" });
  const ch = tr.changes();
  eq("every touched file is reported once", ch.map((c) => c.path).sort(), ["gone/a.typ", "gone/p.png", "main.typ", "moved/mv.typ", "mv.typ", "new/x.typ", "pic.bin"]);
  eq("kinds: created, deleted, binary", [ch.find((c) => c.path === "gone/p.png"), ch.find((c) => c.path === "pic.bin"), ch.find((c) => c.path === "mv.typ")?.deleted, ch.find((c) => c.path === "moved/mv.typ")?.created], [{ path: "gone/p.png", created: false, deleted: true, added: 0, removed: 0, binary: true }, { path: "pic.bin", created: true, deleted: false, added: 0, removed: 0, binary: true }, true, true]);
  await tr.revert();
  eq("undo restores files, binaries and what was moved", [[...files.keys()].sort(), files.get("main.typ"), Array.from(files.get("gone/p.png") as Uint8Array)], [["gone/a.typ", "gone/p.png", "main.typ", "mv.typ"], "keep\n", [5, 5]]);
  eq("undo restores deleted empty folders and removes created ones", [ws.dirs().filter((d) => ["gone", "gone/empty", "hollow", "fresh", "fresh/inner", "new", "moved"].includes(d))], [["gone", "gone/empty", "hollow"]]);
  eq("nothing left to undo", tr.changes(), []);
}

console.log("the prompt");
{
  const { readFileSync } = await import("node:fs");
  const { buildSystemPrompt } = await import("../src/ai/prompts/build.ts");
  const src = { system: readFileSync("src/ai/prompts/system.md", "utf8"), modes: {} };
  const prompt = buildSystemPrompt(src, { mode: "chat", entry: "main.typ", language: "English", rounds: 5, skills: [] });
  ok("it describes the layout and the read-the-map-first rule", prompt.includes("`/workspace`") && prompt.includes("/workspace-<id>/") && prompt.includes("read `/timeline.json` before you open any snapshot") && prompt.includes("list_fonts") && prompt.includes("view_file"), prompt.slice(0, 200));
  ok("it names every file tool", ["write_file", "edit_file", "create_dir", "move_path", "copy_path", "delete_path"].every((x) => prompt.includes(x)));
}

console.log("fonts");
{
  const fams = describeFonts();
  eq("families from the bundled files", fams.map((f) => f.family), ["Libertinus Serif", "New Computer Modern", "New Computer Modern Math", "DejaVu Sans Mono"]);
  eq("styles in a sensible order", fams.map((f) => f.styles), [["regular", "italic", "semibold", "semibold italic", "bold", "bold italic"], ["regular", "italic", "bold", "bold italic"], ["regular", "book", "bold"], ["regular", "oblique", "bold", "bold oblique"]]);
  ok("a file the table does not know still shows up", describeFonts(["Foo-Regular.otf"])[0].family === "Foo-Regular");
  const { ws } = fsWs({});
  const t = createTools({ ws, services: noServices, skills: [] });
  const all = await call(t, "list_fonts", {});
  ok("list_fonts names the families and the fallback rule", all.includes("Libertinus Serif — regular, italic") && all.includes("DejaVu Sans Mono") && all.includes("falls back"), all);
  eq("filter", (await call(t, "list_fonts", { query: "math" })).split("\n")[0].startsWith("New Computer Modern Math"), true);
  ok("no match", formatFonts(fams, "zzz").includes('No installed font matches "zzz"'));
}

console.log("text diff");
{
  eq("identical", unifiedDiff("a\nb\n", "a\nb\n", "x", "y"), "The files are identical.");
  eq("a changed line with context", unifiedDiff("1\n2\n3\n4\n5\n", "1\n2\nTHREE\n4\n5\n", "a", "b"), "--- a\n+++ b\n@@ -1,5 +1,5 @@\n 1\n 2\n-3\n+THREE\n 4\n 5");
  const far = unifiedDiff(Array.from({ length: 30 }, (_, i) => `l${i}`).join("\n"), Array.from({ length: 30 }, (_, i) => (i === 3 || i === 25 ? "X" : `l${i}`)).join("\n"), "a", "b");
  eq("two distant changes make two hunks", far.split("\n").filter((l) => l.startsWith("@@")).length, 2);
  ok("added and deleted lines", unifiedDiff("a\n", "a\nb\nc\n", "x", "y").includes("+b\n+c") && unifiedDiff("a\nb\n", "a\n", "x", "y").includes("-b"));
  ok("huge differences are summarised", unifiedDiff("x\n".repeat(3000), "y\n".repeat(3000), "a", "b").includes("differ in a large area"));
}

/* ---------- the history as workspaces ---------- */
let tick = 0, n = 0;
const clock = { now: () => Date.UTC(2026, 4, 1, 10, 0) + ++tick * 60_000, id: () => `${((++n * 2654435761) >>> 0).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000` };
async function withHistory() {
  const live = fsWs({ "main.typ": "= Title\nOne\n", "logo.png": bytes(1, 2, 3) });
  const tl = new Timeline("p", new MemoryStorage(), { readAll: () => new Map(live.files), apply: async () => {} }, () => ({ maxNodes: 100, maxBytes: 1e9 }), clock);
  await tl.load();
  live.files.set("main.typ", "= Title\nOne\nTwo\n");
  await tl.snapshot({ kind: "ai", author: "ai", summary: "Added a second line.", detail: "" });
  live.files.set("main.typ", "= Title\nOne\nTwo\nThree\n"); live.files.set("extra.typ", "e\n");
  await tl.snapshot({ kind: "user", author: "user" });
  live.files.set("main.typ", "= Title\nWORKING COPY\n");
  tl.markDirty();
  const history = createHistoryMount({ nodes: () => tl.getState().nodes, headId: () => tl.getState().headId, dirty: () => tl.getState().dirty, read: (id, p) => tl.readFile(id, p) });
  return { live, tl, history };
}

console.log("the history map (/timeline.json)");
{
  const { history, tl, live } = await withHistory();
  const text = history.index();
  let json: any = null;
  try { json = JSON.parse(text); } catch (e) { json = null; }
  ok("it is valid JSON", json !== null, text.slice(0, 200));
  const [newest, middle, oldest] = json.snapshots;
  eq("one entry per snapshot, newest first, with the id used in its path", [json.snapshots.length, newest.path === `/workspace-${newest.id}`, newest.current === true, middle.current, oldest.kind], [3, true, true, undefined, "init"]);
  eq("it is a tree: parents, children and roots", [newest.parent === middle.id, middle.parent === oldest.id, oldest.parent, oldest.children, json.roots, json.current === newest.id], [true, true, null, [middle.id], [oldest.id], true]);
  eq("the working copy is reported as not in any snapshot", json.workspaceHasEditsNotInAnySnapshot, true);
  eq("each entry says who, what and which files changed", [middle.by, middle.title, middle.changes], ["ai", "Added a second line.", { files: 1, added: 1, removed: 0, paths: ["main.typ"], more: 0 }]);
  eq("the newest changed a file and added one", newest.changes.paths, ["extra.typ", "main.typ"]);
  ok("it explains what the kinds mean", json.kinds.ai && json.kinds.user && json.layout["/workspace"]);
  eq("one snapshot per line (a long history stays readable)", text.split("\n").filter((l) => l.startsWith("    {")).length, 3);
  const empty = JSON.parse(renderIndex([], null, false));
  eq("an empty history is still valid", [empty.snapshots, empty.roots, empty.current], [[], [], null]);

  // a branch
  const first = tl.getState().nodes[0].id;
  await tl.restore(first);
  eq("going back moves 'current' to the older snapshot", JSON.parse(history.index()).snapshots.find((s: any) => s.current)?.path.endsWith(first.replace(/-/g, "").slice(0, 8)), true);
  live.files.set("main.typ", "= Title\nA new direction\n");
  await tl.snapshot({ kind: "user", author: "user" });
  const branched = JSON.parse(history.index());
  const rootEntry = branched.snapshots.find((s: any) => s.parent === null);
  eq("editing from there makes a second child of the first snapshot, and that child is now current", [rootEntry.children.length, branched.snapshots.find((s: any) => s.current)?.parent === rootEntry.id, branched.roots], [2, true, [rootEntry.id]]);
}

console.log("history workspaces in the tools");
{
  const { live, history, tl } = await withHistory();
  const t = createTools({ ws: live.ws, services: { ...noServices, history }, skills: [] });
  const [newest, middle, oldest] = history.entries();
  const snap = (e: { ref: string }, p = "") => `/workspace-${e.ref}${p ? "/" + p : ""}`;

  const root = await call(t, "list_files", { path: "/" });
  ok("the root lists the project, every snapshot and the map, and says to read the map first", root.includes("/workspace/") && root.includes(`/workspace-${newest.ref}/  (current snapshot)`) && root.includes(`/workspace-${oldest.ref}/`) && root.includes("/timeline.json") && root.includes("read it before opening a snapshot"), root);
  ok("the plain listing mentions the history", (await call(t, "list_files", {})).includes("read /timeline.json first"));

  const guard = (s: string) => s.startsWith("Error:") && s.includes("Read /timeline.json first");
  ok("a snapshot cannot be read, listed, searched, diffed or copied before the map is read", guard(await call(t, "read_file", { path: snap(middle, "main.typ") })) && guard(await call(t, "list_files", { path: snap(middle) })) && guard(await call(t, "search", { query: "Two", path: snap(middle) })) && guard(await call(t, "diff_files", { a: snap(middle, "main.typ"), b: "main.typ" })) && guard(await call(t, "copy_path", { from: snap(middle, "main.typ"), to: "back.typ" })) && guard(await call(t, "view_file", { path: snap(middle, "logo.png") })));
  eq("nothing was copied by the refused copy", live.files.has("back.typ"), false);

  const idx = await call(t, "read_file", { path: "/timeline.json" });
  ok("reading the map works and unlocks the snapshots", idx.includes('"snapshots"') && idx.includes(middle.ref), idx.slice(0, 120));
  eq("a snapshot's files, as they were", (await call(t, "read_file", { path: snap(middle, "main.typ") })).split("\n").slice(1), ["1\t= Title", "2\tOne", "3\tTwo"]);
  eq("the first snapshot has the first text", (await call(t, "read_file", { path: snap(oldest, "main.typ") })).split("\n").slice(1), ["1\t= Title", "2\tOne"]);
  eq("HEAD is an alias of the current snapshot", (await call(t, "read_file", { path: "/workspace-head/main.typ" })).includes("Three"), true);
  ok("a unique prefix of an id works", (await call(t, "read_file", { path: `/workspace-${oldest.ref.slice(0, 6)}/main.typ` })).includes("One"));
  ok("a file that was not there", (await call(t, "read_file", { path: snap(oldest, "extra.typ") })).startsWith("Error:") && (await call(t, "read_file", { path: "/workspace-deadbeef/main.typ" })).startsWith("Error:"));
  eq("listing a snapshot", (await call(t, "list_files", { path: snap(newest) })).split("\n").map((l) => l.replace(/ +\(.*$/, "")), [snap(newest, "extra.typ"), snap(newest, "logo.png"), snap(newest, "main.typ")]);
  ok("searching one snapshot finds its text only", (await call(t, "search", { query: "Three", path: snap(newest) })).includes(snap(newest, "main.typ") + ":4:") && (await call(t, "search", { query: "Three", path: snap(middle) })) === "No matches.");
  ok("a search without a path stays in the project", (await call(t, "search", { query: "WORKING" })).startsWith("main.typ:2:"));
  const diff = await call(t, "diff_files", { a: snap(middle, "main.typ"), b: "main.typ" });
  ok("diff between a snapshot and the working copy", diff.includes(`--- ${snap(middle, "main.typ")}`) && diff.includes("-One") && diff.includes("+WORKING COPY"), diff);

  eq("copy one old file back into the project", [await call(t, "copy_path", { from: snap(oldest, "main.typ"), to: "restored.typ" }), live.files.get("restored.typ")], ["OK: copied /workspace-" + oldest.ref + "/main.typ to restored.typ (1 file).", "= Title\nOne\n"]);
  eq("copy a whole snapshot, binary files included", [(await call(t, "copy_path", { from: snap(newest), to: "old" })).startsWith("OK: copied"), [...live.files.keys()].filter((k) => k.startsWith("old/")).sort(), Array.from(live.files.get("old/logo.png") as Uint8Array)], [true, ["old/extra.typ", "old/logo.png", "old/main.typ"], [1, 2, 3]]);

  const ro = (s: string) => s.startsWith("Error:") && s.includes("read-only");
  ok("nothing in the history can be changed", ro(await call(t, "write_file", { path: snap(middle, "x.typ"), content: "x" })) && ro(await call(t, "edit_file", { path: snap(middle, "main.typ"), old_str: "Two", new_str: "2" })) && ro(await call(t, "delete_path", { path: snap(middle, "main.typ") })) && ro(await call(t, "create_dir", { path: snap(middle, "d") })) && ro(await call(t, "move_path", { from: snap(middle, "main.typ"), to: "m.typ" })) && ro(await call(t, "move_path", { from: "main.typ", to: snap(middle, "m.typ") })) && ro(await call(t, "copy_path", { from: "main.typ", to: "/timeline.json" })) && ro(await call(t, "write_file", { path: "/timeline.json", content: "{}" })));
  eq("the history is untouched", [(await tl.readFile(middle.ref === "" ? "" : tl.getState().nodes[1].id, "main.typ")), tl.getState().nodes.length], ["= Title\nOne\nTwo\n", 3]);

  // a new set of tools is a new run: the map has to be read again
  const t2 = createTools({ ws: live.ws, services: { ...noServices, history }, skills: [] });
  ok("each run must read the map again (it may have changed)", guard(await call(t2, "read_file", { path: snap(middle, "main.typ") })));
  const none = createTools({ ws: live.ws, services: noServices, skills: [] });
  ok("without any history", (await call(none, "read_file", { path: "/timeline.json" })).includes('"snapshots": []') && (await call(none, "read_file", { path: "/workspace-abcd1234/main.typ" })).startsWith("Error:"));
}

console.log("pictures");
{
  const png = bytes(137, 80, 78, 71, 1, 2, 3);
  const { ws } = fsWs({ "a.png": png, "vector.svg": "<svg/>", "doc.bin": bytes(0, 1), "t.typ": "x" });
  const blind = createTools({ ws, services: noServices, skills: [] });
  ok("a model that cannot see is told so", (await call(blind, "view_file", { path: "a.png" })).includes("cannot look at pictures"));
  ok("text, svg and unknown files point to the right tool", (await call(blind, "view_file", { path: "t.typ" })).includes("use read_file") && (await call(blind, "view_file", { path: "vector.svg" })).includes("read its source") && (await call(blind, "view_file", { path: "doc.bin" })).includes("only pictures"));
  ok("read_file refuses binary files and says what to use", (await call(blind, "read_file", { path: "a.png" })).includes("view_file"));

  const seeing = createTools({ ws, services: noServices, skills: [], caps: { images: true }, resize: async (b, type) => (b.length > 100 ? null : { bytes: bytes(7, 7), mediaType: "image/jpeg", note: "scaled" }) });
  const raw = await (seeing.view_file as any).execute({ path: "a.png" }, { toolCallId: "t", messages: [] });
  eq("a picture comes back with a summary, a media type and base64 (resized by the hook)", [raw.summary, raw.mediaType, raw.base64], ["Picture a.png (7 B, scaled)", "image/jpeg", "Bwc="]);
  const out = await (seeing.view_file as any).toModelOutput({ toolCallId: "t", input: { path: "a.png" }, output: raw });
  eq("the model receives the picture itself", out, { type: "content", value: [{ type: "text", text: "Picture a.png (7 B, scaled)" }, { type: "file", mediaType: "image/jpeg", data: { type: "data", data: "Bwc=" } }] });
  eq("text results stay text, errors stay errors", [await (seeing.view_file as any).toModelOutput({ toolCallId: "t", input: {}, output: "some text" }), await (seeing.view_file as any).toModelOutput({ toolCallId: "t", input: {}, output: "Error: no" })], [{ type: "text", value: "some text" }, { type: "error-text", value: "Error: no" }]);

  // the user sees the summary, never the bytes
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  let step = 0;
  const model = new MockLanguageModelV4({ doStream: async () => {
    step++;
    const parts = step === 1
      ? [{ type: "stream-start", warnings: [] }, { type: "tool-call", toolCallId: "v", toolName: "view_file", input: JSON.stringify({ path: "a.png" }) }, { type: "finish", usage, finishReason: { unified: "tool-calls", raw: "x" } }]
      : [{ type: "stream-start", warnings: [] }, { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "A small picture." }, { type: "text-end", id: "t" }, { type: "finish", usage, finishReason: { unified: "stop", raw: "x" } }];
    return { stream: convertArrayToReadableStream(parts as never[]) };
  } });
  const seen: string[] = [];
  const res = await runAgent({ model, system: "s", history: [], user: "look", tools: seeing, maxRounds: 3, signal: new AbortController().signal, onEvent: (e) => { if (e.type === "tool-result") seen.push(e.output); } });
  eq("the event shows the summary", seen, ["Picture a.png (7 B, scaled)"]);
  const toolMsg = res.messages.find((m) => m.role === "tool") as any;
  eq("and the history holds the picture for the model", toolMsg.content[0].output.type, "content");
  const stored = dropBinary(res.messages as ModelMessage[]).find((m) => m.role === "tool") as any;
  eq("a stored copy drops the picture's bytes", stored.content[0].output.value.map((v: any) => v.type === "text" ? v.text : v.type), ["Picture a.png (7 B, scaled)", "[picture omitted]"]);
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
