/** Tests for the chat sidebar's core (streaming previews, history budget, context, attachments, the chat runner).   Run: npm run test:chat */
import { ZipWriter, BlobWriter, TextReader } from "@zip.js/zip.js";
import type { ModelMessage } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";

const mem = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };

import { applyMention, findMentions, mentionQuery, suggestPaths } from "../src/ai/mentions.ts";
import { changeRange } from "../src/ai/diff.ts";
import { previewFor } from "../src/ai/streaming.ts";
import { compactHistory, dropBinary, sizeOf, slimHistory } from "../src/ai/compact.ts";
import { buildChatMessage } from "../src/ai/chatContext.ts";
import { AttachmentError, docxToText, prepareAttachment } from "../src/ai/attachments.ts";
import { saveChatFiles } from "../src/ai/chatFiles.ts";
import { createTools } from "../src/ai/tools.ts";
import { runAgent } from "../src/ai/engine.ts";
import { createTools } from "../src/ai/tools.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { buildSkills } from "../src/ai/skills/registry.ts";
import { buildSystemPrompt } from "../src/ai/prompts/build.ts";
import { getChat, loadChatFor, setChat, continueChat, undoLastTurn, resetChat } from "../src/ai/chatStore.ts";
import { sendMessage } from "../src/ai/chatRunner.ts";
import { setMaxRounds, setStreamEdits } from "../src/ai/settings.ts";
import { acquire, release } from "../src/ai/lock.ts";
import { setHandoffHandler } from "../src/timeline/handoff.ts";
import type { AgentServices, AgentWorkspace } from "../src/ai/types.ts";

let failed = 0;
const ok = (name: string, cond: boolean, extra?: unknown) => { if (!cond) { failed++; console.log(`  ✗ ${name}`, extra ?? ""); } else console.log("  ✓ " + name); };
const eq = (name: string, got: unknown, want: unknown) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);

console.log("changeRange");
{
  const apply = (a: string, b: string) => { const c = changeRange(a, b); return a.slice(0, c.from) + c.insert + a.slice(c.to); };
  for (const [a, b] of [["hello world", "hello brave world"], ["abc", "abc"], ["", "x"], ["x", ""], ["aXb", "aYYb"], ["a😀b", "a😁b"], ["😀", "😁😀"], ["same\nlines\n", "same\nlines\nmore\n"]]) eq(`turns ${JSON.stringify(a)} into ${JSON.stringify(b)}`, apply(a, b), b);
  eq("only the middle is replaced", changeRange("hello world", "hello brave world"), { from: 6, to: 6, insert: "brave " });
  const c = changeRange("a😀b", "a😁b");
  ok("never splits a surrogate pair", c.from === 1 && c.to === 3 && c.insert === "😁", c);
}

console.log("mentions");
{
  const paths = ["main.typ", "chapters/intro.typ", "refs.bib", "img/logo.png", "notes (v2).txt"];
  eq("finds mentioned files", findMentions("Look at @main.typ and @chapters/intro.typ.", paths), ["main.typ", "chapters/intro.typ"]);
  eq("trailing punctuation is not part of the name", findMentions("see (@refs.bib), @main.typ?", paths), ["refs.bib", "main.typ"]);
  eq("unknown names and e-mail addresses are ignored", findMentions("mail me@main.typ or @nope.typ", paths), []);
  eq("each file once", findMentions("@main.typ @main.typ", paths), ["main.typ"]);
  eq("at the start of the text", findMentions("@refs.bib please", paths), ["refs.bib"]);
  eq("query before the caret", mentionQuery("Check @cha", 10), { start: 6, query: "cha" });
  eq("no query inside a word or after a space", [mentionQuery("a@b", 3), mentionQuery("Check @x ok", 11), mentionQuery("@", 1)], [null, null, { start: 0, query: "" }]);
  
  eq("suggestions: prefix of the file name beats a later match", suggestPaths(paths, "in")[0], "chapters/intro.typ");
  eq("suggestions: letters in order", suggestPaths(paths, "mtp"), ["main.typ"]);
  eq("no query offers the first files", suggestPaths(paths, "", 2).length, 2);
  eq("limit", suggestPaths(paths, "", 3).length, 3);
  eq("apply", applyMention("Check @cha now", 10, 6, "chapters/intro.typ"), { text: "Check @chapters/intro.typ  now", caret: 26 });
}

console.log("previewFor");
{
  const base = (p: string) => (p === "a.typ" ? "one\ntwo\nthree\n" : null);
  eq("write_file waits for a whole line", previewFor("write_file", { path: "n.typ", content: "= Title" }, base), null);
  eq("write_file shows whole lines only", previewFor("write_file", { path: "n.typ", content: "= Title\nBody te" }, base), { path: "n.typ", text: "= Title\n" });
  eq("write_file needs a path", previewFor("write_file", { content: "x\n" }, base), null);
  eq("bad path", previewFor("write_file", { path: "../x", content: "x\n" }, base), null);
  eq("edit_file needs new_str", previewFor("edit_file", { path: "a.typ", old_str: "two" }, base), null);
  eq("edit_file previews the replacement", previewFor("edit_file", { path: "a.typ", old_str: "two", new_str: "TWO and mo" }, base), { path: "a.typ", text: "one\nTWO and mo\nthree\n" });
  eq("edit_file: ambiguous or missing old_str shows nothing", [previewFor("edit_file", { path: "a.typ", old_str: "e", new_str: "x" }, base), previewFor("edit_file", { path: "a.typ", old_str: "zzz", new_str: "x" }, base)], [null, null]);
  eq("edit_file: unknown file", previewFor("edit_file", { path: "no.typ", old_str: "a", new_str: "b" }, base), null);
  eq("other tools", previewFor("compile", {}, base), null);
}

console.log("compactHistory");
{
  const u = (t: string): ModelMessage => ({ role: "user", content: t });
  const bigCtx = (n: number) => `<context>\n${"x".repeat(n)}\n</context>\n\nquestion ${n}`;
  const turn = (i: number): ModelMessage[] => [
    u(bigCtx(3000 + i)),
    { role: "assistant", content: [{ type: "tool-call", toolCallId: "c" + i, toolName: "edit_file", input: { path: "a", old_str: "o".repeat(2000), new_str: "n".repeat(2000) } }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "c" + i, toolName: "edit_file", output: { type: "text", value: "r".repeat(2000) } }] },
    { role: "assistant", content: "done " + i },
  ];
  const msgs = [0, 1, 2, 3].flatMap(turn);
  eq("under budget: untouched (same array)", compactHistory(msgs, { maxChars: 1_000_000 }) === msgs, true);
  const small = compactHistory(msgs, { maxChars: sizeOf(msgs) - 1000 });
  ok("older turns lose stale snapshots, long results and long edit arguments", sizeOf(small) < sizeOf(msgs) && !JSON.stringify(small.slice(0, 4)).includes("xxxx") && JSON.stringify(small.slice(0, 4)).includes("[older result omitted]") && JSON.stringify(small.slice(0, 4)).includes("arguments left out"));
  eq("the last two turns are untouched", small.slice(-8), msgs.slice(-8));
  eq("same number of messages (nothing dropped yet)", small.length, msgs.length);
  const tiny = compactHistory(msgs, { maxChars: 9000 });
  ok("still too big: the oldest turns are dropped, with a note", tiny.length < msgs.length && String((tiny[0] as any).content).includes("left out") && tiny[1].role === "user", tiny.map((m) => m.role));
  eq("a single huge turn is kept", compactHistory(turn(0), { maxChars: 10 }).length, 4);
  const slim = slimHistory(msgs);
  ok("every finished turn is slimmed, even under budget", !JSON.stringify(slim).includes("xxxx") && !JSON.stringify(slim).includes("rrrr") && JSON.stringify(slim).includes(`"path":"a"`));
  eq("a resumed turn keeps what it read", slimHistory(msgs, 1).slice(-4), msgs.slice(-4));
  const withFile: ModelMessage[] = [u("<context>\nsnap\n</context>\n\n<attachments>\nnotes\n</attachments>\n\nq")];
  eq("attachments survive slimming", slimHistory(withFile)[0].content, "<attachments>\nnotes\n</attachments>\n\nq");
  const withImg: ModelMessage[] = [{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image", image: new Uint8Array(5000), mediaType: "image/png" }] }];
  eq("dropBinary keeps text, notes the rest", dropBinary(withImg)[0].content, [{ type: "text", text: "hi" }, { type: "text", text: "[attachment omitted]" }]);
}

/* ---------- fake workspace ---------- */
function fakeWs(initial: Record<string, string>) {
  const store = new Map(Object.entries(initial));
  const base = new Map<string, string | null>();
  const log: string[] = [];
  const updates: string[] = [];
  const ws: AgentWorkspace = {
    files: () => [...store].filter(([p]) => base.get(p) !== null).map(([path, t]) => ({ path, size: t.length, text: true })),
    readText: (p) => (base.has(p) ? base.get(p)! : store.get(p) ?? null),
    writeText: async (p, t) => { base.delete(p); log.push("write:" + p); store.set(p, t); },
    dirs: () => [],
    readData: (p) => (base.has(p) ? base.get(p)! : store.get(p) ?? null),
    writeData: async (p, d) => { if (typeof d !== "string") throw new Error("binary"); base.delete(p); log.push("write:" + p); store.set(p, d); },
    createDir: async () => {},
    remove: async (p) => { log.push("remove:" + p); store.delete(p); },
    compile: async () => ({ problems: [], missing: [], ok: true }),
    entry: () => "main.typ", active: () => "main.typ",
    editor: () => ({ path: "main.typ", cursorLine: 2, selection: "Hello", selectionLines: [2, 2] }),
    stream: {
      begin: async (p) => { log.push("begin:" + p); if (!base.has(p)) base.set(p, store.has(p) ? store.get(p)! : null); if (!store.has(p)) store.set(p, ""); },
      update: (p, t) => { updates.push(t); store.set(p, t); },
      end: (p) => { log.push("end:" + p); if (!base.has(p)) return; const b = base.get(p)!; base.delete(p); if (b === null) store.delete(p); else store.set(p, b); },
    },
  };
  return { ws, store, log, updates };
}
const services: AgentServices = { searchPackages: async () => [], packageReadme: async () => null, packageFiles: async () => null, packageFile: async () => null };

console.log("buildChatMessage");
{
  const { ws } = fakeWs({ "main.typ": "= A\nHello world\n= B\n", "ch.typ": "x" });
  const m = buildChatMessage({ ws, problems: [], missing: [], mentions: [], attachments: [], text: "Make it bold" });
  ok("snapshot, then the user's words", m.startsWith("<context>") && m.endsWith("</context>\n\nMake it bold"));
  ok("pointers: project, cursor and selection, no file contents", m.includes('<project entry="main.typ" active="main.typ" files="2"/>') && m.includes('cursor_line="2"') && m.includes('<selection lines="2-2">\nHello\n</selection>') && !m.includes("Hello world"), m);
  ok("compile ok", m.includes('<compile status="ok"/>'));
  const big = Array.from({ length: 800 }, (_, i) => (i % 100 === 0 ? `= Heading ${i}` : `text line ${i}`)).join("\n");
  const { ws: ws2 } = fakeWs({ "main.typ": big });
  ws2.editor = () => ({ path: "main.typ", cursorLine: 400, selection: "", selectionLines: null });
  const m2 = buildChatMessage({ ws: ws2, problems: [{ severity: "error", path: "main.typ", line: 5, col: 1, message: "boom" }], missing: [{ spec: "@preview/x:1.0.0", reason: "offline" }], mentions: [{ path: "ch.typ", text: "a\nb" }], attachments: [{ name: "n.txt", text: "notes", truncated: true }], text: "q" });
  ok("big file: nothing of its text is sent", m2.length < 1000 && !m2.includes("text line") && m2.includes('lines="800"'), m2);
  ok("errors, missing packages, mentions, attachments", m2.includes('<compile status="failed" errors="1">') && m2.includes("missing package @preview/x:1.0.0: offline") && m2.includes("ch.typ (2 lines)") && m2.includes('<attachment name="n.txt" truncated="true">'));
  const { ws: ws3 } = fakeWs({ "a.typ": "x" }); ws3.editor = undefined;
  ok("works without an editor", !buildChatMessage({ ws: ws3, problems: [], missing: [], mentions: [], attachments: [], text: "q" }).includes("<editor"));
}

console.log("attachments");
{
  const enc = (s: string) => new TextEncoder().encode(s);
  const t = await prepareAttachment({ name: "notes.md", bytes: enc("# Hi\nthere") }, { images: false, pdf: false });
  eq("text file", [t.kind, t.text, t.truncated], ["text", "# Hi\nthere", false]);
  const long = await prepareAttachment({ name: "a.txt", bytes: enc("x".repeat(70_000)) }, { images: false, pdf: false });
  eq("long text is cut and flagged", [long.text!.length, long.truncated], [60_000, true]);
  const code = (e: unknown) => (e instanceof AttachmentError ? e.code : String(e));
  const fails = async (f: { name: string; bytes: Uint8Array }, caps = { images: false, pdf: false }) => { try { await prepareAttachment(f, caps); return "no error"; } catch (e) { return code(e); } };
  eq("image refused when the model cannot see", await fails({ name: "p.PNG", bytes: new Uint8Array(10) }), "image-unsupported");
  const img = await prepareAttachment({ name: "p.png", bytes: new Uint8Array(10) }, { images: true, pdf: false });
  eq("image sent as it is when the model can", [img.kind, img.native?.type, (img.native as any).mediaType, img.text], ["image", "file", "image/png", undefined]);
  eq("image too large", await fails({ name: "p.jpg", bytes: new Uint8Array(6_000_000) }, { images: true, pdf: false }), "too-large");
  const pdf = await prepareAttachment({ name: "d.pdf", bytes: new Uint8Array(10) }, { images: false, pdf: true });
  eq("pdf sent as a file when the model takes pdf", [pdf.kind, pdf.native?.type, (pdf.native as any).mediaType], ["pdf", "file", "application/pdf"]);
  eq("pdf that cannot be read as text is an error", await fails({ name: "d.pdf", bytes: enc("not a pdf") }), "unreadable");
  eq("binary file is unsupported", await fails({ name: "x.bin", bytes: new Uint8Array([1, 2, 0, 3]) }), "unsupported");
  eq("invalid utf-8 is unsupported", await fails({ name: "x.dat", bytes: new Uint8Array([0xff, 0xfe, 0xfd, 0x80]) }), "unsupported");
  eq("zip is unsupported", await fails({ name: "a.zip", bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]) }), "unsupported");
  eq("accented text decodes", (await prepareAttachment({ name: "v.txt", bytes: enc("Xin chào — Việt Nam") }, { images: false, pdf: false })).text, "Xin chào — Việt Nam");

  const zw = new ZipWriter(new BlobWriter("application/zip"));
  await zw.add("word/document.xml", new TextReader('<w:document><w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:t>Line</w:t><w:tab/><w:t>two &#233;</w:t></w:r></w:p></w:body></w:document>'));
  const docx = new Uint8Array(await (await zw.close()).arrayBuffer());
  eq("docx text", await docxToText(docx), "Hello & welcome\nLine\ttwo é");
  eq("docx through prepareAttachment", (await prepareAttachment({ name: "r.docx", bytes: docx }, { images: false, pdf: false })).kind, "docx");
  const d = fakeWs({}); d.ws.readData = () => docx;
  const read = String(await (createTools({ ws: d.ws, services, skills: [] }).read_file as any).execute({ path: "chat/r.docx", start_line: 2 }, { toolCallId: "t", messages: [] }));
  ok("read_file gives any part of an uploaded Word file", read.includes("2\tLine\ttwo é") && !read.includes("Hello"), read);
  eq("broken docx", await fails({ name: "r.docx", bytes: enc("nope") }), "unreadable");
}

/* ---------- scripted model ---------- */
type Call = { name: string; input: unknown; chunks?: string[] };
type Step = { text?: string; calls?: Call[] };
const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
function scripted(steps: Step[]) {
  let i = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      const s = steps[Math.min(i++, steps.length - 1)];
      const parts: unknown[] = [{ type: "stream-start", warnings: [] }];
      if (s.text) parts.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: s.text }, { type: "text-end", id: "t" });
      (s.calls ?? []).forEach((c, k) => {
        const id = `c${i}-${k}`, json = JSON.stringify(c.input);
        parts.push({ type: "tool-input-start", id, toolName: c.name });
        for (const d of c.chunks ?? [json]) parts.push({ type: "tool-input-delta", id, delta: d });
        parts.push({ type: "tool-input-end", id }, { type: "tool-call", toolCallId: id, toolName: c.name, input: json });
      });
      parts.push({ type: "finish", usage, finishReason: { unified: s.calls?.length ? "tool-calls" : "stop", raw: "x" } });
      return { stream: convertArrayToReadableStream(parts as never[]) };
    },
  });
}
const split = (json: string, n: number) => { const out: string[] = []; for (let i = 0; i < json.length; i += n) out.push(json.slice(i, i + n)); return out; };

console.log("engine: streamed tool arguments");
{
  const { ws } = fakeWs({ "main.typ": "one\ntwo\n" });
  const input = { path: "main.typ", old_str: "two", new_str: "TWO" };
  const events: string[] = [];
  const out = await runAgent({
    model: scripted([{ calls: [{ name: "edit_file", input, chunks: split(JSON.stringify(input), 6) }] }, { text: "done" }]),
    system: "s", history: [], user: "go", tools: createTools({ ws, services, skills: buildSkills({}), finish: false }), maxRounds: 3, signal: new AbortController().signal,
    streamTools: ["edit_file"], throttleMs: 0,
    onEvent: (e) => { if (e.type === "tool-start" || e.type === "tool-call") events.push(e.type); if (e.type === "tool-input") events.push("input:" + Object.keys(e.partial as object).join(",")); },
  });
  eq("status", out.status, "done");
  ok("tool-start first, then growing partial inputs, then the call", events[0] === "tool-start" && events.at(-1) === "tool-call" && events.some((e) => e === "input:path,old_str,new_str") && events.some((e) => e === "input:path"), events);
  const quiet: string[] = [];
  await runAgent({ model: scripted([{ calls: [{ name: "edit_file", input, chunks: split(JSON.stringify(input), 6) }] }, { text: "d" }]), system: "s", history: [], user: "go", tools: createTools({ ws, services, skills: [], finish: false }), maxRounds: 3, signal: new AbortController().signal, onEvent: (e) => quiet.push(e.type) });
  ok("no tool-input events unless the tool is listed", !quiet.includes("tool-input") && quiet.includes("tool-start"), quiet);
}

console.log("chat runner");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const skillFiles: Record<string, string> = {};
for (const p of walk("src/ai/skills").filter((f) => f.endsWith(".md"))) skillFiles["./" + relative("src/ai/skills", p)] = readFileSync(p, "utf8");
const SKILLS = buildSkills(skillFiles);
const sources = { system: readFileSync("src/ai/prompts/system.md", "utf8"), modes: { debug: readFileSync("src/ai/prompts/debug.md", "utf8"), chat: readFileSync("src/ai/prompts/chat.md", "utf8") } };
const resources = { SKILLS, systemPrompt: (i: any) => buildSystemPrompt(sources, { ...i, skills: SKILLS }) };
const langs = { language: "English", resources };
{
  await loadChatFor("p1");
  eq("an empty chat loads", [getChat().projectId, getChat().loaded, getChat().turns.length], ["p1", true, 0]);

  // 1. a question: no edits
  const a = fakeWs({ "main.typ": "= A\nHello world\n" });
  await sendMessage({ projectId: "p1", ws: a.ws, services, text: "What does #set do?", files: [], mentions: [], problems: [], missing: [], ...langs, model: scripted([{ text: "It changes defaults." }]) });
  let st = getChat(), t0 = st.turns[0];
  eq("question: done, no changes, text shown", [t0.status, t0.changes.length, t0.steps.map((s) => s.kind), t0.steps[0].text], ["done", 0, ["text"], "It changes defaults."]);
  ok("history holds the user message with its context", st.history.length === 2 && String((st.history[0] as any).content).includes("<context>") && String((st.history[0] as any).content).endsWith("What does #set do?"));
  eq("usage counted", t0.usage, { input: 10, output: 5 });
  eq("the draft is cleared, nothing is left over", [st.draft, st.pending.length, st.live === t0.id], ["", 0, true]);

  // 2. an edit, streamed into the editor
  const input = { path: "main.typ", old_str: "Hello world", new_str: "Hello brave new world\nSecond line" };
  const b = fakeWs({ "main.typ": "= A\nHello world\n" });
  await sendMessage({ projectId: "p1", ws: b.ws, services, text: "Rewrite the greeting", files: [], mentions: ["main.typ"], problems: [], missing: [], ...langs, streamThrottleMs: 0,
    model: scripted([{ calls: [{ name: "edit_file", input, chunks: split(JSON.stringify(input), 8) }] }, { calls: [{ name: "compile", input: {} }] }, { text: "Changed the greeting." }]) });
  st = getChat(); const t1 = st.turns[1];
  eq("edit: done with the three steps", [t1.status, t1.round], ["done", 3]);
  eq("edit: the file holds the final text", b.store.get("main.typ"), "= A\nHello brave new world\nSecond line\n");
  ok("edit: the editor saw previews that grew, then one commit, then end", b.updates.length > 0 && b.log.includes("begin:main.typ") && b.log.includes("write:main.typ") && b.log.at(-1) !== "write:main.typ" || b.log.includes("end:main.typ"), b.log);
  ok("edit: previews grow towards the final text", b.updates.length >= 3 && b.updates.every((u) => u.startsWith("= A\n")) && b.updates.at(-1) === "= A\nHello brave new world\nSecond line\n" && b.updates.every((u, i, a) => i === 0 || u.length >= a[i - 1].length), b.updates);
  eq("edit: the change is recorded", t1.changes, [{ path: "main.typ", created: false, deleted: false, added: 2, removed: 1 }]);
  ok("edit: the mentioned file went into the context", String((st.history.find((m: any) => m.role === "user" && String(m.content).includes("Rewrite the greeting")) as any).content).includes("main.typ (2 lines)"));

  await undoLastTurn();
  st = getChat();
  eq("undo restores the file and marks the turn", [b.store.get("main.typ"), st.turns[1].reverted, st.turns[1].changes.length], ["= A\nHello world\n", true, 0]);

  // 3. a new file written by streaming, then a failing call: the half-written file goes away
  const c = fakeWs({ "main.typ": "x" });
  const wf = { path: "new.typ", content: "= New\nLine two\nLine three\n" };
  await sendMessage({ projectId: "p1", ws: c.ws, services, text: "Create a file", files: [], mentions: [], problems: [], missing: [], ...langs, streamThrottleMs: 0,
    model: scripted([{ calls: [{ name: "write_file", input: wf, chunks: split(JSON.stringify(wf), 7) }] }, { text: "Created." }]) });
  eq("write_file creates the file with the final content", c.store.get("new.typ"), wf.content);
  ok("the file was opened before it was written", c.log.indexOf("begin:new.typ") !== -1 && c.log.indexOf("begin:new.typ") < c.log.indexOf("write:new.typ"), c.log);
  eq("recorded as created", getChat().turns.at(-1)!.changes.map((x) => [x.path, x.created]), [["new.typ", true]]);

  const d = fakeWs({ "main.typ": "keep me\n" });
  const bad = { path: "main.typ", old_str: "does not exist", new_str: "zzz\nzzz" };
  await sendMessage({ projectId: "p1", ws: d.ws, services, text: "Bad edit", files: [], mentions: [], problems: [], missing: [], ...langs, streamThrottleMs: 0,
    model: scripted([{ calls: [{ name: "edit_file", input: bad, chunks: split(JSON.stringify(bad), 5) }] }, { text: "Sorry." }]) });
  eq("a failed edit leaves the file as it was", d.store.get("main.typ"), "keep me\n");
  ok("the failed tool call is shown as failed", getChat().turns.at(-1)!.steps.some((s) => s.kind === "tool" && s.failed === true));

  // 4. streaming off: no previews, same result
  setStreamEdits(false);
  const e = fakeWs({ "main.typ": "= A\nHello world\n" });
  await sendMessage({ projectId: "p1", ws: e.ws, services, text: "Edit", files: [], mentions: [], problems: [], missing: [], ...langs, streamThrottleMs: 0,
    model: scripted([{ calls: [{ name: "edit_file", input, chunks: split(JSON.stringify(input), 8) }] }, { text: "ok" }]) });
  eq("no streaming: no previews and the final text", [e.updates.length, e.log.some((l) => l.startsWith("begin:")), e.store.get("main.typ")], [0, false, "= A\nHello brave new world\nSecond line\n"]);
  setStreamEdits(true);

  // 5. the round limit, then continue
  const f = fakeWs({ "main.typ": "x\n" });
  const model = scripted([{ calls: [{ name: "read_file", input: { path: "main.typ" } }] }, { text: "All read." }]);
  await sendMessage({ projectId: "p1", ws: f.ws, services, text: "Look", files: [], mentions: [], problems: [], missing: [], ...langs, model, maxRounds: 1 });
  eq("limit reached after one round", getChat().turns.at(-1)!.status, "limit");
  await continueChat();
  eq("continue finishes the same turn", [getChat().turns.at(-1)!.status, getChat().turns.at(-1)!.steps.at(-1)?.text], ["done", "All read."]);
  eq("still one turn per message", getChat().turns.length, 6);

  // 6. not configured, busy, attachments in the message
  await sendMessage({ projectId: "p1", ws: f.ws, services, text: "No model", files: [], mentions: [], problems: [], missing: [], ...langs });
  eq("without a model the turn explains why", [getChat().turns.at(-1)!.status, getChat().turns.at(-1)!.error?.code], ["error", "not-configured"]);
  const before = getChat().turns.length;
  acquire("debug");
  await sendMessage({ projectId: "p1", ws: f.ws, services, text: "Busy", files: [], mentions: [], problems: [], missing: [], ...langs, model: scripted([{ text: "x" }]) });
  release("debug");
  eq("ignored while a Debug run owns the project", getChat().turns.length, before);
  const g = fakeWs({ "main.typ": "x\n" });
  g.ws.writeData = async (p, d) => { g.store.set(p, d as string); }; // this one takes binary files too
  g.ws.readText = (p) => { const v: unknown = g.store.get(p); return typeof v === "string" ? v : null; };
  await sendMessage({ projectId: "p1", ws: g.ws, services, text: "Use these", mentions: [], problems: [], missing: [], ...langs, model: scripted([{ text: "ok" }]),
    files: [{ name: "notes.txt", kind: "text", bytes: new TextEncoder().encode("ALPHA"), text: "ALPHA" }, { name: "pic.png", kind: "image", bytes: new Uint8Array(3), native: { type: "file", data: new Uint8Array(3), mediaType: "image/png", filename: "pic.png" } }] });
  const userMsg = getChat().history.find((m: any) => m.role === "user" && JSON.stringify(m.content).includes("Use these")) as any;
  ok("uploads are named, not inlined; images also travel as parts", Array.isArray(userMsg.content) && userMsg.content[0].text.includes("<chat_files>\nchat/notes.txt (") && !userMsg.content[0].text.includes("<attachment ") && userMsg.content[1].type === "file" && userMsg.content[1].mediaType === "image/png", userMsg.content);
  eq("the turn lists its attachments", getChat().turns.at(-1)!.attachments, [{ name: "notes.txt", kind: "text" }, { name: "pic.png", kind: "image" }]);
  eq("uploads are saved into chat/", [g.store.get("chat/notes.txt"), (g.store.get("chat/pic.png") as unknown as Uint8Array).length], ["ALPHA", 3]);
  await undoLastTurn();
  ok("undo keeps what the user uploaded", g.store.has("chat/notes.txt"));
  const note = (text: string) => ({ name: "notes.txt", kind: "text" as const, bytes: new TextEncoder().encode(text), text });
  const again = await saveChatFiles(g.ws, [note("ALPHA"), note("BETA"), { ...note("x"), name: "../.a/b.txt" }]);
  eq("same file reused, a different one numbered, unsafe names cleaned", again.saved.map((x) => x.path), ["chat/notes.txt", "chat/notes-2.txt", "chat/_.a_b.txt"]);
  const full = fakeWs({}); full.ws.writeData = async () => { throw new Error("quota"); };
  eq("a file that cannot be saved is handed back", (await saveChatFiles(full.ws, [note("A")])).unsaved.length, 1);
  await sendMessage({ projectId: "p1", ws: g.ws, services, text: "And again", files: [], mentions: [], problems: [], missing: [], ...langs, model: scripted([{ text: "ok" }]) });
  const later = JSON.stringify(getChat().history);
  ok("a later turn still knows the paths, without the bytes", later.includes("chat/pic.png") && later.includes("[attachment omitted]") && !later.includes('"mediaType":"image/png"'), later);

  // 7. the timeline is told where work changes hands
  {
    const calls: string[] = [];
    const h2 = fakeWs({ "main.typ": "= A\nHello world\n" });
    setHandoffHandler({ before: async () => { calls.push("before:" + h2.store.get("main.typ")!.length); }, after: async (i) => { calls.push(`after:${i.status}:${i.summary}:${h2.store.get("main.typ")!.length}`); } });
    const inp = { path: "main.typ", old_str: "Hello world", new_str: "Hi" };
    await sendMessage({ projectId: "p1", ws: h2.ws, services, text: "Shorten", files: [], mentions: [], problems: [], missing: [], ...langs, model: scripted([{ calls: [{ name: "edit_file", input: inp }] }, { text: "**Shortened** the greeting.\nDone." }]) });
    eq("before the edit and after it, with the assistant's first line as the summary", calls, ["before:16", "after:done:Shortened the greeting.:7"]);
    calls.length = 0;
    const lim = scripted([{ calls: [{ name: "read_file", input: { path: "main.typ" } }] }, { text: "ok" }]);
    await sendMessage({ projectId: "p1", ws: h2.ws, services, text: "Look", files: [], mentions: [], problems: [], missing: [], ...langs, model: lim, maxRounds: 1 });
    await continueChat();
    eq("a paused run hands over too, and continuing starts with a new handover", calls.map((c) => c.split(":").slice(0, 2).join(":")), ["before:7", "after:limit", "before:7", "after:done"]);
    setHandoffHandler(null);
  }

  // 8. switching projects
  resetChat();
  eq("reset forgets the state", [getChat().projectId, getChat().turns.length], [null, 0]);
  setChat({});
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
