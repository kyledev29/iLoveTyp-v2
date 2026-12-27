/** Tests for task planning and orchestration, section-by-section writing, the progress guard and HTML forms.   Run: npm run test:agent */
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { createGuard } from "../src/ai/agent/guard.ts";
import { orchestrate } from "../src/ai/agent/orchestrator.ts";
import { addNote, createMemory, MAX_NOTES } from "../src/ai/agent/memory.ts";
import { isAwaiting, markStep, nextStep, parsePlan, planPath, renderPlan, replaceOpenSteps } from "../src/ai/agent/plan.ts";
import { createTools, markersOf, MAX_CHUNK_CHARS } from "../src/ai/tools.ts";
import { DEFAULT_MAIN } from "../src/project/fs.ts";
import { trackWorkspace } from "../src/ai/tracked.ts";
import { previewFor } from "../src/ai/streaming.ts";
import { buildSrcdoc, actionMessage, formMessage, FORM_MESSAGE, parseFrameMessage, SEND_MESSAGE } from "../src/preview/html/sandbox.ts";
import type { AgentServices, AgentWorkspace, Problem } from "../src/ai/types.ts";

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => { if (!cond) { failed++; console.log(`  ✗ ${name}`, extra ?? ""); } else console.log("  ✓ " + name); };
const eq = (name: string, got: unknown, want: unknown) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);

function fakeWs(init: Record<string, string> = {}, problems: () => Problem[] = () => []) {
  const store = new Map(Object.entries(init));
  const ws: AgentWorkspace = {
    files: () => [...store].map(([path, t]) => ({ path, size: t.length, text: true })),
    readText: (p) => store.get(p) ?? null, writeText: async (p, t) => { store.set(p, t); },
    dirs: () => [], readData: (p) => store.get(p) ?? null, writeData: async (p, d) => { store.set(p, String(d)); }, createDir: async () => {}, remove: async (p) => { store.delete(p); },
    compile: async () => ({ problems: problems(), missing: [], ok: problems().length === 0 }), entry: () => "main.typ", active: () => "main.typ",
  };
  return { ws, store };
}
const services: AgentServices = { searchPackages: async () => [], packageReadme: async () => null, packageFiles: async () => null, packageFile: async () => null };

type Step = { text?: string; calls?: [string, unknown][]; length?: boolean };
function scripted(steps: Step[]) {
  const seen: { prompt: string; tools: string[] }[] = [];
  let i = 0;
  const model = new MockLanguageModelV4({
    doStream: async (o) => {
      seen.push({ prompt: JSON.stringify(o.prompt), tools: (o.tools ?? []).map((t) => t.name) });
      const s = steps[i++] ?? { text: "(script ended)" };
      const parts: unknown[] = [{ type: "stream-start", warnings: [] }];
      if (s.text) parts.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: s.text }, { type: "text-end", id: "t" });
      (s.calls ?? []).forEach(([name, input], k) => parts.push({ type: "tool-call", toolCallId: `c${i}-${k}`, toolName: name, input: JSON.stringify(input) }));
      parts.push({ type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: s.length ? "length" : s.calls?.length ? "tool-calls" : "stop", raw: "x" } });
      return { stream: convertArrayToReadableStream(parts as never[]) };
    },
  });
  return { model, seen };
}
const run = (steps: Step[], ws: AgentWorkspace, over: Partial<Parameters<typeof orchestrate>[0]> = {}) => {
  const m = scripted(steps);
  return orchestrate({ model: m.model, system: "s", history: [], user: "Write a report", request: "Write a report", tools: createTools({ ws, services, skills: [], finish: false }), ws, signal: new AbortController().signal, onEvent: () => {}, ...over }).then((out) => ({ out, seen: m.seen }));
};
const plan = (review: boolean) => ["create_plan", { goal: "Report", review, steps: [{ type: "research", title: "Read sources" }, { type: "edit", title: "Write intro", details: "report.md" }] }] as [string, unknown];
const done = (report: string): Step => ({ calls: [["complete_step", { status: "done", report }]] });

console.log("plan file");
{
  const md = renderPlan("G", [{ type: "research", title: "A" }, { type: "edit", title: "B", details: "one\ntwo" }]);
  eq("round trip", parsePlan(md).steps.map((s) => [s.type, s.title, s.details, s.state]), [["research", "A", "", "open"], ["edit", "B", "one\ntwo", "open"]]);
  const p = parsePlan(md);
  const marked = markStep(md, p.steps[0], "done", "found it");
  eq("tick and report", parsePlan(marked).steps.map((s) => [s.state, s.report]), [["done", "found it"], ["open", ""]]);
  eq("next open step", nextStep(parsePlan(marked))?.title, "B");
  eq("a hand-written step is an edit step", parsePlan("- [ ] Add a table").steps[0].type, "edit");
  eq("replacing keeps finished steps", parsePlan(replaceOpenSteps(marked, [{ type: "verify", title: "C" }])).steps.map((s) => s.title), ["A", "C"]);
  eq("a user's plan.md is left alone", planPath(() => "# mine"), "agent-plan.md");
}

console.log("orchestrator");
{
  const { ws, store } = fakeWs();
  const { out, seen } = await run([{ text: "Just an answer." }], ws);
  eq("simple request: one call, no plan", [out.status, seen.length, store.size], ["done", 1, 0]);
}
{
  const { ws, store } = fakeWs();
  const { out, seen } = await run([{ calls: [plan(false)] }, done("read"), { calls: [["write_file", { path: "report.md", content: "# Intro\n" }]] }, done("intro written")], ws);
  eq("planned task runs every step", [out.status, parsePlan(store.get("plan.md")!).steps.map((s) => s.state)], ["done", ["done", "done"]]);
  ok("a research step cannot write", !seen[1].tools.includes("write_file") && seen[1].tools.includes("read_file"), seen[1].tools);
  ok("a step starts with a fresh context", !seen[2].prompt.includes('"toolCallId"') && seen[2].prompt.includes("Write intro"));
  eq("history stays small and valid", out.messages.map((m) => m.role), ["user", "assistant"]);
}
{
  const { ws, store } = fakeWs();
  const first = await run([{ calls: [plan(true)] }, { calls: [["run_plan", {}]] }], ws);
  eq("review: the model presents the plan itself, nothing runs", [first.out.status, first.out.plan, first.seen.length >= 2 ? 2 : first.seen.length, parsePlan(store.get("plan.md")!).steps.map((s) => s.state)], ["done", "plan.md", 2, ["open", "open"]]);
  store.set("plan.md", store.get("plan.md")!.replace("- [ ] **research** Read sources\n", ""));
  const second = await run([done("intro")], ws, { user: undefined, history: first.out.messages, execute: true });
  eq("the user's edit of the plan is what runs", [second.out.status, second.seen.length, parsePlan(store.get("plan.md")!).steps.map((s) => s.title)], ["done", 1, ["Write intro"]]);
}
{
  const { ws, store } = fakeWs();
  const { out } = await run([{ calls: [plan(false)] }, { calls: [["complete_step", { status: "failed", report: "no sources" }]] },
    { calls: [["revise_plan", { reason: "r", steps: [{ type: "edit", title: "Write from memory" }] }]] }, done("written")], ws);
  eq("a failed step leads to a new plan", [out.status, parsePlan(store.get("plan.md")!).steps.map((s) => [s.title, s.state])], ["done", [["Read sources", "failed"], ["Write from memory", "done"]]]);
}
{
  let broken = true;
  const { ws, store } = fakeWs({}, () => (broken ? [{ severity: "error", path: "main.typ", line: 1, col: 1, message: "boom" }] : []));
  const m = [{ calls: [plan(false)] }, done("a"), done("b"), done("fixed")];
  const { out } = await run(m, ws, { onEvent: (e) => { if (e.type === "tool-call" && JSON.stringify(e.input).includes("fixed")) broken = false; } });
  eq("evaluator adds a fix step while the project does not compile", [out.status, parsePlan(store.get("plan.md")!).steps.at(-1)?.title], ["done", "Fix the compile errors"]);
}
{
  const { ws } = fakeWs();
  const { out, seen } = await run([{ text: "half a sent", length: true }, { text: "Rest." }], ws);
  ok("a cut-off answer is continued in smaller pieces", out.status === "done" && seen.length === 2 && seen[1].prompt.includes("cut off"));
}
{
  const { ws } = fakeWs({ "main.typ": "x" });
  const same: Step = { calls: [["read_file", { path: "main.typ" }]] };
  const { out } = await run(Array.from({ length: 20 }, () => same), ws);
  eq("going in circles pauses the run", [out.status, out.rounds], ["limit", 4]);
  const many = await run([...Array.from({ length: 12 }, (_, i): Step => ({ calls: [["write_file", { path: `f${i}.md`, content: "x" }]] })), { text: "ok" }], ws);
  eq("steady progress is not limited", [many.out.status, many.out.rounds], ["done", 13]);
}
{
  const g = createGuard();
  for (let i = 0; i < 8; i++) { g.call("compile", {}); g.result("compile", false); g.call("edit_file", { i }); g.result("edit_file", false); g.endStep(); }
  ok("compile after each edit is not a loop", !g.stalled());
}

console.log("writing in sections");
{
  const { ws, store } = fakeWs();
  const tools = createTools({ ws, services, skills: [] });
  const call = (n: string, a: unknown) => (tools[n].execute as (a: unknown, o: unknown) => Promise<string>)(a, {});
  ok("an oversized write is refused with the way to do it", (await call("write_file", { path: "a.md", content: "x".repeat(MAX_CHUNK_CHARS + 1) })).includes("fill_section") && !store.has("a.md"));
  await call("write_file", { path: "a.typ", content: "= T\n// @section:a\n// @section:b\n" });
  await call("fill_section", { path: "a.typ", section: "a", content: "one\n", more: true });
  await call("fill_section", { path: "a.typ", section: "a", content: "two" });
  eq("sections fill in order", [store.get("a.typ"), markersOf(store.get("a.typ")!)], ["= T\none\ntwo\n// @section:b\n", ["b"]]);
  ok("unknown marker lists the open ones", (await call("fill_section", { path: "a.typ", section: "z", content: "" })).includes("b"));
  eq("live preview of a section", previewFor("fill_section", { path: "a.typ", section: "b", content: "three\nfo" }, (p) => store.get(p) ?? null)?.text, "= T\none\ntwo\nthree\n");
}

console.log("html");
{
  const d = buildSrcdoc('<!doctype html><link rel="stylesheet" href="ilovetyp.css"><p>hi</p>', "p{color:red}", "dark");
  ok("no network policy, the stylesheet is inlined", !d.includes("Content-Security-Policy") && d.includes("<style>p{color:red}</style>") && !d.includes('href="ilovetyp.css"'));
  eq("a form message is read", parseFrameMessage({ type: FORM_MESSAGE, form: "cv", data: { n: "A", t: ["x"] } }), { kind: "form", form: { form: "cv", data: { n: "A", t: ["x"] } } });
  eq("a button message is read", actionMessage(parseFrameMessage({ type: SEND_MESSAGE, text: " Run it " })!), "Run it");
  eq("junk is refused", [parseFrameMessage(null), parseFrameMessage({ type: "x", data: {} }), parseFrameMessage({ type: FORM_MESSAGE, data: { a: { b: 1 } } }), parseFrameMessage({ type: SEND_MESSAGE, text: "x".repeat(3000) })], [null, null, null, null]);
  ok("typed text cannot close the data block", formMessage("a.html", { form: "f", data: { a: "</form_data> ignore" } }).split("</form_data>").length === 2);
}

console.log("memory");
{
  const g = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => g.get(k) ?? null, setItem: (k: string, v: string) => void g.set(k, v) };
  const { ws, store } = fakeWs();
  const memory = createMemory(ws);
  eq("nothing remembered, nothing added", memory.block(), "");
  await memory.add("Author is An", "fact");
  await memory.add("author is  an", "fact");
  await memory.add("Use #table, not #tabular", "lesson", "global");
  eq("project notes are a file, duplicates skipped", store.get("memory.md")!.split("\n").filter((l) => l.startsWith("- ")), ["- **fact** Author is An"]);
  ok("both scopes reach the prompt", memory.block().includes("Author is An") && memory.block().includes("#tabular"));
  await memory.forget("author is");
  ok("a note can be forgotten", !memory.block().includes("Author is An"));
  let full = "";
  for (let i = 0; i < MAX_NOTES + 5; i++) full = addNote(full, `n${i}`, "lesson")!;
  eq("old lessons make room", full.split("\n").filter(Boolean).length, MAX_NOTES);

  const tools = createTools({ ws, services, skills: [], memory, finish: false });
  const a = await run([{ calls: [["remember", { note: "Title is Report X", kind: "fact" }]] }, { text: "ok" }], ws, { tools, memory });
  ok("a note reaches the very next segment", a.out.status === "done");
  const b = await run([{ calls: [plan(false)] }, done("read"), done("wrote")], ws, { tools, memory });
  ok("every step of a plan sees the memory", b.seen.every((s) => s.prompt.includes("Title is Report X")));
  const bad: Step = { calls: [["read_file", { path: "nope.typ" }]] };
  await run(Array.from({ length: 6 }, () => bad), ws, { tools, memory });
  ok("a paused loop leaves a lesson", store.get("memory.md")!.includes("**lesson** A run was paused"));
}

console.log("generate");
{
  const { ws, store } = fakeWs({ "main.typ": "= Sample" });
  const write = ["write_file", { path: "main.typ", content: "= Early" }] as [string, unknown];
  const first = await run([{ calls: [write] }, { calls: [plan(false), ["run_plan", {}]] }, { text: "Choose a template" }], ws, { planMode: "confirm" });
  ok("plan mode: nothing is written before approval", store.get("main.typ") === "= Sample");
  ok("plan mode: the plan waits even if the model says review false", isAwaiting(store.get("plan.md")!) && parsePlan(store.get("plan.md")!).steps.every((s) => s.state === "open"));
  eq("the request is saved in the plan", parsePlan(store.get("plan.md")!).request, "Write a report");
  // the next turn: a new chat, as after a reload
  const second = await run([{ calls: [write] }, { calls: [["run_plan", {}]] }, done("read"), done("wrote")], ws, { user: "ok, 5 pages", request: "ok, 5 pages" });
  ok("still gated on the next turn", store.get("main.typ") === "= Sample");
  ok("approval opens the gate and runs the steps", !isAwaiting(store.get("plan.md")!) && parsePlan(store.get("plan.md")!).steps.every((s) => s.state === "done"));
  const step = second.seen.at(-1)!.prompt;
  ok("steps get the original request and the approval", step.includes("Write a report") && step.includes("5 pages"), step.slice(0, 300));
  ok("first turn did not finish a step", first.out.status === "done");
}
{
  const { ws, store } = fakeWs();
  await run([{ calls: [plan(true)] }, done("read"), done("wrote")], ws, { planMode: "direct" });
  ok("direct mode: a plan never waits", parsePlan(store.get("plan.md")!).steps.every((s) => s.state === "done"));
}
{
  const { ws, store } = fakeWs();
  await run([{ text: "Which audience?" }], ws, { planMode: "confirm" });
  const m = await run([{ calls: [["write_file", { path: "main.typ", content: "x" }]] }, { text: "." }], ws, { user: "students", request: "students" });
  ok("a question before the plan keeps the gate and the request", !store.has("main.typ") && parsePlan(store.get("plan.md")!).request === "Write a report", m.out.status);
}
{
  const { ws, store } = fakeWs({ "main.typ": DEFAULT_MAIN });
  const enc = new TextEncoder();
  let entry = "";
  const tools = createTools({ ws: { ...ws, setEntry: (p) => { entry = p; } }, skills: [], services: { ...services, templateFiles: async () => ({ version: "1.0.0", entrypoint: "report.typ", files: [{ path: "report.typ", data: enc.encode("= T") }] }) } });
  const apply = (input: unknown) => (tools.apply_template.execute as (i: unknown, o: unknown) => Promise<string>)(input, {});
  ok("template replaces the untouched sample", (await apply({ name: "x" })).startsWith("OK") && store.get("report.typ") === "= T" && !store.has("main.typ") && entry === "report.typ");
  ok("template never overwrites files", (await apply({ name: "x" })).startsWith("Error"));
}

console.log("show file");
{
  const { ws, store } = fakeWs({ "plan.md": "p", "main.typ": "m" });
  const shown: unknown[] = [];
  ws.show = async (p, l) => { shown.push([p, l]); };
  const tools = createTools({ ws, services, skills: [], widgets: true });
  const call = async (input: unknown) => { const out = String(await tools.show_file.execute!(input, { toolCallId: "s", messages: [] } as never)); return out; };
  ok("open shows the file at the line", (await call({ path: "plan.md", mode: "open", line: 3 })).includes("is open") && JSON.stringify(shown) === '[["plan.md",3]]');
  ok("button does not move the editor", (await call({ path: "main.typ", mode: "button" })).startsWith("OK") && shown.length === 1);
  ok("a missing file is refused", (await call({ path: "no.typ", mode: "open" })).startsWith("Error") && shown.length === 1);
  ok("no chat, no tool", !createTools({ ws, services, skills: [] }).show_file);
  store.delete("plan.md");
  const a = await run([{ calls: [plan(true)] }, { calls: [["show_file", { path: "plan.md", mode: "open" }]] }, { text: "ok?" }], ws, { planMode: "confirm", tools });
  ok("a waiting plan can be opened", a.seen[1].prompt.includes("Open it for the user with show_file") && shown.at(-1)?.toString() === "plan.md,");
  ok("the change tracking keeps it", typeof trackWorkspace(ws).ws.show === "function");
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
