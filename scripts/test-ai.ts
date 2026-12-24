/** Tests for the agent core (skills, prompts, tools, context, tracking, the tool loop with a scripted model).   Run: npm run test:ai */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { APICallError, type ToolSet } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { parseFrontmatter } from "../src/ai/skills/frontmatter.ts";
import { autoSkills, buildSkills, readSkill, renderSkill, skillIndex, type Skill } from "../src/ai/skills/registry.ts";
import { buildSystemPrompt } from "../src/ai/prompts/build.ts";
import { cleanPath, createTools } from "../src/ai/tools.ts";
import { buildDebugMessage } from "../src/ai/context.ts";
import { lineStats, trackWorkspace } from "../src/ai/tracked.ts";
import { runAgent } from "../src/ai/engine.ts";
import { toProblems } from "../src/ai/adapt.ts";
import type { AgentServices, AgentWorkspace, CompileReport, Problem } from "../src/ai/types.ts";

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => { if (!cond) { failed++; console.log(`  ✗ ${name}`, extra ?? ""); } else console.log("  ✓ " + name); };
const eq = (name: string, got: unknown, want: unknown) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);

/* ---------- skills on disk ---------- */
const root = "src/ai/skills";
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files: Record<string, string> = {};
for (const p of walk(root).filter((f) => f.endsWith(".md"))) files["./" + relative(root, p).replaceAll("\\", "/")] = readFileSync(p, "utf8");
const skills = buildSkills(files);

console.log("frontmatter");
const fm = parseFrontmatter('---\nname: x\ndescription: >\n  one\n  two\nlicense: MIT\nmetadata:\n  author: me\n  version: "1.0.0"\n  auto-load: "debug,generate"\n---\n# Body\n');
eq("folded description", fm.data.description, "one two");
eq("nested metadata", fm.data.metadata, { author: "me", version: "1.0.0", "auto-load": "debug,generate" });
eq("body", fm.body, "# Body");
eq("no front matter", parseFrontmatter("just text").data, {});
eq("CRLF", parseFrontmatter("---\r\nname: a\r\n---\r\nbody").data.name, "a");

console.log("bundled skills");
ok("typst-syntax and typst-debugging exist", skills.some((s) => s.name === "typst-syntax") && skills.some((s) => s.name === "typst-debugging"));
for (const s of skills) {
  ok(`${s.name}: valid name/description`, /^[a-z0-9-]{1,64}$/.test(s.name) && s.description.length > 20 && s.description.length <= 1024);
  ok(`${s.name}: has a body`, s.body.length > 500);
}
const syntax = skills.find((s) => s.name === "typst-syntax")!;
eq("syntax references", Object.keys(syntax.refs).sort(), ["references/layout.md", "references/math.md", "references/scripting.md"]);
eq("syntax license/metadata", [syntax.license, syntax.metadata.author, syntax.metadata.version], ["MIT", "iLoveTyp", "1.0.0"]);
ok("every reference named in SKILL.md exists", [...syntax.body.matchAll(/references\/[a-z]+\.md/g)].every((m) => m[0] in syntax.refs));
eq("auto-load debug", autoSkills(skills, "debug").map((s) => s.name), ["typst-debugging", "typst-syntax"]);
eq("auto-load chat: the syntax skill only", autoSkills(skills, "chat").map((s) => s.name), ["typst-syntax"]);
const synthetic: Skill = { ...syntax, name: "x", autoModes: [], autoErrors: /unknown font/i };
eq("auto-load by error text", autoSkills([synthetic], "chat", ["unknown font family: Arial"]).map((s) => s.name), ["x"]);
ok("render includes reference list", renderSkill(syntax).includes("references/math.md"));
ok("readSkill main", readSkill(skills, "typst-syntax").startsWith("<skill"));
ok("readSkill file", readSkill(skills, "typst-syntax", "references/math.md").includes("identifiers"));
ok("readSkill unknown", readSkill(skills, "nope").startsWith("Error:"));
ok("readSkill unknown file", readSkill(skills, "typst-syntax", "x.md").startsWith("Error:"));
let threw = false; try { buildSkills({ "./a/SKILL.md": "---\nname: b\ndescription: d long enough text\n---\nx" }); } catch { threw = true; }
ok("name must match folder", threw);

console.log("prompts");
const sys = buildSystemPrompt(
  { system: readFileSync("src/ai/prompts/system.md", "utf8"), modes: { debug: readFileSync("src/ai/prompts/debug.md", "utf8") } },
  { mode: "debug", entry: "main.typ", language: "Vietnamese", rounds: 5, skills },
);
ok("placeholders are all filled", !/\{\{/.test(sys));
ok("entry, language and rounds", sys.includes("`main.typ`") && sys.includes("in Vietnamese") && sys.includes("at most 5 rounds"));
ok("skill index lists both skills", sys.includes("- typst-debugging:") && sys.includes("- typst-syntax:"));
ok("auto-loaded skills are embedded", sys.includes('<skill name="typst-syntax">') && sys.includes('<skill name="typst-debugging">'));
ok("index text matches", skillIndex(skills).split("\n").length === skills.length);

/* ---------- an in-memory workspace ---------- */
function fakeWs(initial: Record<string, string>, opts: { binary?: string[] } = {}) {
  const store = new Map(Object.entries(initial));
  const writes: string[] = [];
  const ws: AgentWorkspace = {
    files: () => [...[...store].map(([path, t]) => ({ path, size: t.length, text: true })), ...(opts.binary ?? []).map((path) => ({ path, size: 10, text: false }))],
    readText: (p) => store.get(p) ?? null,
    writeText: async (p, t) => { writes.push(p); store.set(p, t); },
    dirs: () => [],
    readData: (p) => store.get(p) ?? null,
    writeData: async (p, d) => { if (typeof d !== "string") throw new Error("binary"); writes.push(p); store.set(p, d); },
    createDir: async () => {},
    remove: async (p) => { store.delete(p); },
    compile: async (): Promise<CompileReport> => {
      const problems: Problem[] = [];
      for (const [path, t] of store) t.split("\n").forEach((l, i) => { if (l.includes("#foo")) problems.push({ severity: "error", path, line: i + 1, col: l.indexOf("#foo") + 1, message: "unknown variable: foo" }); });
      return { problems, missing: [], ok: problems.length === 0 };
    },
    entry: () => "main.typ", active: () => "main.typ",
  };
  return { ws, store, writes };
}
const services: AgentServices = { searchPackages: async (q) => (q === "cetz" ? [{ name: "cetz", version: "0.3.4", description: "Drawing", template: false }] : []), packageReadme: async (n) => (n === "cetz" ? "# CeTZ\nUsage" : null), packageFiles: async (n) => (n === "cetz" ? ["LICENSE", "src/", "src/lib.typ", "typst.toml"] : null), packageFile: async (n, v, p) => (n === "cetz" && p === "typst.toml" ? "[package]" : null) };
const call = async (tools: ToolSet, name: string, input: unknown): Promise<string> => String(await (tools[name] as any).execute(input, { toolCallId: "t", messages: [] }));

console.log("tools");
{
  const { ws, store } = fakeWs({ "main.typ": "= Title\nHello #foo\nHello #foo again\n= End\n", "big.typ": Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join("\n") }, { binary: ["logo.png"] });
  const tools = createTools({ ws, services, skills });
  eq("cleanPath", [cleanPath("./a/b.typ"), cleanPath("/a.typ"), cleanPath("../x"), cleanPath("a//b"), cleanPath("a\\b"), cleanPath("  ")], ["a/b.typ", "a.typ", null, null, null, null]);
  ok("list_files shows entry, lines, binary", (await call(tools, "list_files", {})).includes("Entry file: main.typ") && (await call(tools, "list_files", {})).includes("logo.png  (10 B, binary)"));
  const r = await call(tools, "read_file", { path: "main.typ" });
  ok("read_file numbers lines with a tab", r.includes("\n2\tHello #foo"), r);
  const big = await call(tools, "read_file", { path: "big.typ" });
  ok("read_file cuts long files", big.includes("showing 1-400") && big.includes("cut"), big.slice(0, 80));
  ok("read_file range", (await call(tools, "read_file", { path: "big.typ", start_line: 450, end_line: 452 })).endsWith("450\tline 450\n451\tline 451\n452\tline 452"));
  ok("read_file missing/binary", (await call(tools, "read_file", { path: "logo.png" })).startsWith("Error:"));
  ok("read_file bad path", (await call(tools, "read_file", { path: "../x" })).startsWith("Error:"));
  ok("search", (await call(tools, "search", { query: "hello" })).split("\n").length === 2);
  ok("search regex", (await call(tools, "search", { query: "^= ", regex: true, path: "main" })).includes("main.typ:1:"));
  ok("search none", (await call(tools, "search", { query: "zzz" })) === "No matches.");

  const dup = await call(tools, "edit_file", { path: "main.typ", old_str: "Hello #foo", new_str: "Hello" });
  ok("edit_file refuses ambiguous match", dup.startsWith("Error:") && dup.includes("2 times"), dup);
  ok("edit_file not found", (await call(tools, "edit_file", { path: "main.typ", old_str: "Nope", new_str: "x" })).startsWith("Error:"));
  ok("edit_file whitespace hint", (await call(tools, "edit_file", { path: "main.typ", old_str: "Hello   #foo\nHello", new_str: "x" })).includes("whitespace"));
  ok("edit_file no-op", (await call(tools, "edit_file", { path: "main.typ", old_str: "Title", new_str: "Title" })).startsWith("Error:"));
  ok("edit_file missing file", (await call(tools, "edit_file", { path: "nope.typ", old_str: "a", new_str: "b" })).startsWith("Error:"));
  const one = await call(tools, "edit_file", { path: "main.typ", old_str: "Hello #foo again", new_str: "Hello again" });
  ok("edit_file unique edit applies and shows result", one.startsWith("OK:") && one.includes("3\tHello again") && store.get("main.typ")!.includes("Hello again"), one);
  const all = await call(tools, "edit_file", { path: "main.typ", old_str: "Hello", new_str: "Hi", replace_all: true });
  ok("edit_file replace_all", all.includes("(2 places)") && !store.get("main.typ")!.includes("Hello"), all);

  ok("write_file creates", (await call(tools, "write_file", { path: "notes/a.typ", content: "x\ny" })) === "OK: created notes/a.typ (2 lines).");
  ok("write_file replaces", (await call(tools, "write_file", { path: "notes/a.typ", content: "z" })).includes("replaced"));
  ok("write_file refuses non-text", (await call(tools, "write_file", { path: "a.png", content: "x" })).startsWith("Error:"));
  ok("write_file refuses overwriting binary", (await call(tools, "write_file", { path: "logo.png", content: "x" })).startsWith("Error:"));
  ok("write_file refuses bad path", (await call(tools, "write_file", { path: "../a.typ", content: "x" })).startsWith("Error:"));

  store.set("main.typ", "#foo\n");
  const c = await call(tools, "compile", {});
  ok("compile reports errors with the source line", c.startsWith("Compile FAILED: 1 error") && c.includes("main.typ:1:1 unknown variable: foo") && c.includes("    1 | #foo"), c);
  store.set("main.typ", "ok\n"); store.delete("notes/a.typ"); store.delete("big.typ");
  ok("compile ok", (await call(tools, "compile", {})).startsWith("Compile OK"));
  ok("search_packages", (await call(tools, "search_packages", { query: "cetz" })).startsWith("@preview/cetz:0.3.4"));
  ok("search_packages none", (await call(tools, "search_packages", { query: "zz" })) === "No package found.");
  ok("read_package_readme", (await call(tools, "read_package_readme", { name: "@preview/cetz" })).includes("CeTZ"));
  ok("read_package_readme unknown", (await call(tools, "read_package_readme", { name: "nope" })).startsWith("Error:"));
  ok("read_skill tool", (await call(tools, "read_skill", { name: "typst-debugging" })).includes("Missing packages"));
}

console.log("context");
{
  const { ws } = fakeWs({ "main.typ": "= A\n#foo\n", "other.typ": "x" });
  const probs: Problem[] = [
    { severity: "error", path: "main.typ", line: 2, col: 1, message: "unknown variable: foo" },
    { severity: "error", path: "main.typ", line: 2, col: 1, message: "unknown variable: foo" },
    { severity: "warning", path: "main.typ", line: 1, col: 1, message: "careful" },
  ];
  const all = buildDebugMessage(ws, probs, [], { kind: "all" });
  ok("all: problems deduplicated, listed once", (all.match(/unknown variable: foo/g) ?? []).length === 1, all);
  ok("all: whole small file with line numbers", all.includes('<file path="main.typ" all 2 lines') && all.includes("2\t#foo"));
  ok("all: project listing and warnings", all.includes('entry="main.typ"') && all.includes("other.typ (1 lines)") && all.includes("<other_problems>"));
  const one = buildDebugMessage(ws, probs, [], { kind: "one", problem: probs[2] });
  ok("one: focus on the chosen problem", one.includes('<problems count="1">') && one.includes("careful") && one.includes("<other_problems>"));
  const lines = Array.from({ length: 400 }, (_, i) => `l${i + 1}`);
  const { ws: big } = fakeWs({ "main.typ": lines.join("\n") });
  const p2: Problem[] = [{ severity: "error", path: "main.typ", line: 200, col: 1, message: "boom" }];
  const m = buildDebugMessage(big, p2, [], { kind: "all" });
  ok("big file: only a window around the problem", m.includes("excerpts of 400 lines") && m.includes("188\tl188") && m.includes("212\tl212") && !m.includes("\t" + "l50\n") && !m.includes("l300"), m.slice(0, 400));
  const { ws: imp } = fakeWs({ "main.typ": '#import "@preview/cetz:9.9.9": *\n' });
  const mp = buildDebugMessage(imp, [], [{ spec: "@preview/cetz:9.9.9", reason: "offline" }], { kind: "missing", pkg: { spec: "@preview/cetz:9.9.9", reason: "offline" } });
  ok("missing package: listed with import sites", mp.includes("<missing_packages>") && mp.includes("main.typ:1:") && mp.includes("give up"), mp);
  eq("diagnostics adapter", toProblems([{ severity: "error", path: "/main.typ", package: "", from: { line: 4, col: 2 }, to: { line: 4, col: 5 }, message: "m" }, { severity: "error", path: "/lib.typ", package: "@preview/x:1.0.0", from: { line: 0, col: 0 }, to: { line: 0, col: 1 }, message: "inside" }]),
    [{ severity: "error", path: "main.typ", line: 5, col: 3, message: "m" }]);
}

console.log("tracking");
{
  eq("lineStats", lineStats("a\nb\nc", "a\nB\nB2\nc"), { added: 2, removed: 1 });
  const { ws, store } = fakeWs({ "a.typ": "one\ntwo" });
  const t = trackWorkspace(ws);
  await t.ws.writeText("a.typ", "one\ntwo\nthree");
  await t.ws.writeText("a.typ", "one\nTWO\nthree");
  await t.ws.writeText("new.typ", "n");
  eq("changes", t.changes(), [{ path: "a.typ", created: false, deleted: false, added: 2, removed: 1 }, { path: "new.typ", created: true, deleted: false, added: 1, removed: 1 - 1 + 0 }].map((c, i) => (i === 1 ? { ...c, removed: 1 } : c)));
  await t.revert();
  eq("revert restores and removes created files", [store.get("a.typ"), store.has("new.typ")], ["one\ntwo", false]);
  eq("nothing left to revert", t.changes(), []);
}

/* ---------- the tool loop with a scripted model ---------- */
type Step = { text?: string; calls?: { name: string; input: unknown }[]; throwError?: unknown };
const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
function scripted(steps: Step[]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const s = steps[Math.min(i++, steps.length - 1)];
      if (s.throwError) throw s.throwError;
      const parts: unknown[] = [{ type: "stream-start", warnings: [] }];
      if (s.text) parts.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: s.text }, { type: "text-end", id: "t" });
      (s.calls ?? []).forEach((c, k) => parts.push({ type: "tool-call", toolCallId: `c${i}-${k}`, toolName: c.name, input: JSON.stringify(c.input) }));
      parts.push({ type: "finish", usage, finishReason: { unified: s.calls?.length ? "tool-calls" : "stop", raw: "x" } });
      return { stream: convertArrayToReadableStream(parts as never[]) };
    },
  });
}
const run = (model: MockLanguageModelV4, ws: AgentWorkspace, over: Partial<Parameters<typeof runAgent>[0]> = {}) =>
  runAgent({ model, system: "sys", history: [], user: "fix it", tools: createTools({ ws, services, skills }), maxRounds: 5, signal: new AbortController().signal, onEvent: () => {}, ...over });

console.log("engine");
{
  const { ws, store } = fakeWs({ "main.typ": "= A\n#foo\n" });
  const events: string[] = [];
  const out = await run(scripted([
    { text: "Removing the stray call.", calls: [{ name: "edit_file", input: { path: "main.typ", old_str: "#foo\n", new_str: "" } }] },
    { calls: [{ name: "compile", input: {} }] },
    { calls: [{ name: "finish_task", input: { status: "done", summary: "Removed the unknown #foo." } }] },
  ]), ws, { onEvent: (e) => events.push(e.type === "tool-result" ? `${e.name}:${e.failed ? "fail" : "ok"}` : e.type) });
  eq("fix flow: status, summary, rounds", [out.status, out.summary, out.rounds], ["done", "Removed the unknown #foo.", 3]);
  eq("fix flow: the file was edited", store.get("main.typ"), "= A\n");
  eq("fix flow: events", events.filter((e) => e !== "text"), ["round", "tool-call", "edit_file:ok", "round", "tool-call", "compile:ok", "round", "tool-call", "finish_task:ok"]);
  ok("fix flow: usage counted", out.usage.input === 30 && out.usage.output === 15, out.usage);
  ok("fix flow: history has user + every step", out.messages[0].role === "user" && out.messages.length === 1 + 6, out.messages.map((m) => m.role));
}
{
  // round limit, then continue with the same conversation
  const { ws } = fakeWs({ "main.typ": "x" });
  const reads = Array.from({ length: 6 }, () => ({ calls: [{ name: "read_file", input: { path: "main.typ" } }] }));
  const model = scripted([...reads.slice(0, 3), { calls: [{ name: "finish_task", input: { status: "done", summary: "ok" } }] }]);
  const first = await run(model, ws, { maxRounds: 3 });
  eq("limit: stops after maxRounds with tool calls pending", [first.status, first.rounds], ["limit", 3]);
  const second = await run(model, ws, { maxRounds: 3, history: first.messages, user: undefined });
  eq("continue: finishes", [second.status, second.summary, second.rounds], ["done", "ok", 1]);
  ok("continue: history keeps growing", second.messages.length > first.messages.length);
}
{
  const { ws } = fakeWs({ "main.typ": "x" });
  const out = await run(scripted([{ calls: [{ name: "finish_task", input: { status: "gave_up", summary: "Package is offline." } }] }]), ws);
  eq("gave up", [out.status, out.summary], ["gave_up", "Package is offline."]);
  const plain = await run(scripted([{ text: "All good already.\nNothing to change." }]), ws);
  eq("text-only answer counts as done, summary = first line", [plain.status, plain.summary], ["done", "All good already."]);
  const failTool = await run(scripted([{ calls: [{ name: "read_file", input: { path: "../x" } }] }, { calls: [{ name: "finish_task", input: { status: "done", summary: "s" } }] }]), ws);
  eq("a failing tool does not stop the run", failTool.status, "done");
}
{
  const { ws } = fakeWs({ "main.typ": "x" });
  const ctl = new AbortController();
  const out = await run(scripted([{ calls: [{ name: "read_file", input: { path: "main.typ" } }] }, { calls: [{ name: "read_file", input: { path: "main.typ" } }] }]), ws, { signal: ctl.signal, onEvent: (e) => { if (e.type === "round" && e.round === 2) ctl.abort(); } });
  eq("abort", out.status, "aborted");
  ok("abort keeps only whole steps in the history", out.messages.every((m, i, a) => m.role !== "assistant" || a[i + 1]?.role === "tool" || i === a.length - 1), out.messages.map((m) => m.role));
}
{
  const { ws } = fakeWs({ "main.typ": "x" });
  const auth = await run(scripted([{ throwError: new APICallError({ message: "bad key", url: "https://x", requestBodyValues: {}, statusCode: 401 }) }]), ws);
  eq("401 -> auth", [auth.status, auth.error?.code], ["error", "auth"]);
  const rate = await run(scripted([{ throwError: new APICallError({ message: "slow down", url: "https://x", requestBodyValues: {}, statusCode: 429, isRetryable: false }) }]), ws);
  eq("429 -> rate-limit", rate.error?.code, "rate-limit");
  const net = await run(scripted([{ throwError: new TypeError("Failed to fetch") }]), ws);
  eq("network failure -> network", net.error?.code, "network");
}

console.log("settings store");
{
  const mem = new Map<string, string>([["ilovetyp.ai", JSON.stringify({ profiles: [{ id: "a", name: "A", provider: "openai", apiKey: "k", model: "m", baseUrl: "" }, { id: "c", name: "C", provider: "openai-compatible", apiKey: "", model: "m" }, { id: "bad", provider: "nope" }, 5, null], activeId: "gone", maxRounds: 999 })]]);
  (globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };
  const st = await import("../src/ai/settings.ts");
  const s0 = st.getAiSettings();
  eq("garbage is dropped, active falls back, rounds are clamped", [s0.profiles.map((p) => p.id), s0.activeId, s0.maxRounds], [["a", "c"], "a", 30]);
  eq("older profiles get their provider's address; a self-hosted one stays empty", s0.profiles.map((p) => p.baseUrl), ["https://api.openai.com/v1", ""]);
  eq("clampRounds", [st.clampRounds(0), st.clampRounds("7"), st.clampRounds("x"), st.clampRounds(2.9)], [1, 7, 5, 2]);
  const n = st.newProfile("openai-compatible");
  ok("a new profile is not configured", !st.isConfigured(n));
  eq("a new profile starts with its provider's address", [n.baseUrl, st.newProfile("anthropic").baseUrl, st.newProfile("google").baseUrl, st.newProfile("openrouter").baseUrl, st.defaultBaseUrl("openai")], ["http://localhost:11434/v1", "https://api.anthropic.com/v1", "https://generativelanguage.googleapis.com/v1beta", "https://openrouter.ai/api/v1", "https://api.openai.com/v1"]);
  eq("compatible needs a model and an address, not a key", [st.isConfigured({ ...n, model: "m", baseUrl: "" }), st.isConfigured({ ...n, model: "m", baseUrl: "http://localhost:11434/v1" })], [false, true]);
  eq("hosted providers need a key", [st.isConfigured({ ...n, provider: "anthropic", model: "m" }), st.isConfigured({ ...n, provider: "anthropic", model: "m", apiKey: "k" })], [false, true]);
  st.saveProfile(n); st.setActiveProfile(n.id);
  eq("saved and active", [st.getAiSettings().profiles.length, st.activeProfile()?.id === n.id], [3, true]);
  st.removeProfile(n.id);
  eq("removing the active profile selects another", st.getAiSettings().activeId, "a");
  st.setMaxRounds(3);
  eq("persisted", JSON.parse(mem.get("ilovetyp.ai")!).maxRounds, 3);
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
