import { MAX_NOTE_CHARS, type Memory } from "./agent/memory";
import { decodeFile, DEFAULT_MAIN, DEFAULT_MAIN_FILE } from "../project/fs";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { FileData } from "../compiler/protocol";
import { unifiedDiff } from "./diffText";
import { describeFonts, formatFonts } from "./fonts";
import { INDEX, MAIN, parseVPath, renderIndex, type VPath } from "./history";
import { readSkill, type Skill } from "./skills/registry";
import type { AgentServices, AgentWorkspace, CompileReport } from "./types";

/** Tools return plain text (cheaper and clearer for the model than JSON). A text that starts with "Error:" is a failure. */
export const isFailure = (out: string) => out.startsWith("Error:");

const MAX_READ_LINES = 400, MAX_READ_CHARS = 24_000, MAX_HITS = 40, MAX_WRITE_CHARS = 300_000, MAX_README = 10_000, MAX_LISTED = 300, MAX_FILES_PER_OP = 500;
/** One call may not write more than this: a longer answer risks a timeout and loses everything. */
export const MAX_CHUNK_CHARS = 8_000;
const tooBig = (n: number) => `Error: ${n} characters in one call is too much (limit ${MAX_CHUNK_CHARS}). First write_file a skeleton with one marker per section (// @section:intro in .typ, <!-- @section:intro --> in .md and .html), then fill one section per call with fill_section.`;
const MAX_IMAGE_BYTES = 4_000_000, MAX_DOC_CHARS = 30_000;
const TEXT_EXT = /\.(typ|bib|yml|yaml|json|csv|tsv|txt|md|toml|xml|svg|html|css|js)$/i;
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Project paths are relative, without "..", and use "/" only. */
export function cleanPath(p: string): string | null {
  const v = p.trim().replace(/^\.?\/+/, "");
  if (!v || v.includes("\\") || v.split("/").some((s) => s === ".." || s === "" || s === ".")) return null;
  return v;
}

/** A line that only holds a section marker, in any of the comment styles. */
const MARKER_LINE = /^[ \t]*(?:\/\/|<!--|\/\*)[ \t]*@section:([\w-]+)[ \t]*(?:-->|\*\/)?[ \t]*$/;
export const markersOf = (text: string) => text.split("\n").flatMap((l) => MARKER_LINE.exec(l)?.[1] ?? []);
export function fillMarker(text: string, section: string, content: string, more = false): string | null {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => MARKER_LINE.exec(l)?.[1] === section);
  if (at === -1) return null;
  lines.splice(at, 1, content.replace(/\n$/, ""), ...(more ? [lines[at]] : []));
  return lines.join("\n");
}

/** Lines of a text; the empty piece after a final newline is not a line. */
export const splitLines = (t: string) => { const a = t.split("\n"); if (a.length > 1 && a[a.length - 1] === "") a.pop(); return a; };
const numbered = (lines: string[], from: number) => lines.map((l, i) => `${from + i}\t${l}`).join("\n");
const countOf = (text: string, part: string) => { let n = 0, i = 0; while ((i = text.indexOf(part, i)) !== -1) { n++; i += part.length; } return n; };
const under = (path: string, root: string) => path === root || path.startsWith(root + "/");
const extOf = (p: string) => p.slice(p.lastIndexOf(".") + 1).toLowerCase();
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);

function formatReport(r: CompileReport, ws: AgentWorkspace): string {
  const errors = r.problems.filter((p) => p.severity === "error"), warnings = r.problems.length - errors.length;
  const lines: string[] = [];
  if (errors.length === 0 && r.missing.length === 0) lines.push(`Compile OK: no errors${warnings ? `, ${warnings} warning${warnings > 1 ? "s" : ""}` : ""}.`);
  else lines.push(`Compile FAILED: ${errors.length} error${errors.length === 1 ? "" : "s"}${r.missing.length ? `, ${r.missing.length} missing package${r.missing.length === 1 ? "" : "s"}` : ""}, ${warnings} warning${warnings === 1 ? "" : "s"}.`);
  const shown = [...errors, ...r.problems.filter((p) => p.severity !== "error")].slice(0, 15);
  shown.forEach((p, i) => {
    lines.push(`[${i + 1}] ${p.severity} ${p.path}:${p.line}:${p.col} ${p.message}`);
    const src = ws.readText(p.path)?.split("\n")[p.line - 1];
    if (src !== undefined) lines.push(`    ${p.line} | ${src.slice(0, 160)}`);
  });
  if (r.problems.length > shown.length) lines.push(`… and ${r.problems.length - shown.length} more.`);
  for (const m of r.missing) lines.push(`Missing package ${m.spec}: ${m.reason}`);
  return lines.join("\n");
}

/** What `view_file` hands back for a picture: the engine shows `summary` to the user and `toModelOutput` gives the picture to the model. */
export interface ImageResult { summary: string; mediaType: string; base64: string }
const isImageResult = (o: unknown): o is ImageResult => !!o && typeof o === "object" && typeof (o as ImageResult).base64 === "string";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface ToolEnv {
  /** Enables `remember` and `forget`. */
  memory?: Memory;
  /** Enables `show_widget` (the chat can render it). */
  widgets?: boolean;
  ws: AgentWorkspace;
  services: AgentServices;
  skills: Skill[];
  /** Offer `finish_task` (Debug and Generate). The chat ends a turn by simply answering. Default true. */
  finish?: boolean;
  /** What the model can take in. Pictures are only shown to a model that can see them. */
  caps?: { images: boolean };
  /** Scales a big picture down before the model sees it. */
  resize?: (bytes: Uint8Array, mediaType: string) => Promise<{ bytes: Uint8Array; mediaType: string; note: string } | null>;
}

export function createTools({ ws, services, skills, memory, widgets = false, finish = true, caps = { images: false }, resize }: ToolEnv): ToolSet {
  const history = services.history;
  /** A failing tool must still answer the model, so exceptions become "Error:" texts. */
  const safe = <A, R extends string | ImageResult = string>(fn: (a: A) => Promise<R> | R) => async (a: A): Promise<R | string> => {
    try { return await fn(a); } catch (e) { return `Error: ${e instanceof Error ? e.message : String(e)}`; }
  };

  // Snapshot ids mean nothing by themselves, so a snapshot cannot be opened before the map of the history has been read.
  let indexRead = false;
  const needIndex = `Error: snapshot ids mean nothing by themselves. Read ${INDEX} first (read_file ${INDEX}): it says what each snapshot is and how they relate. Then open the one you need.`;
  const noHistory = "Error: this project has no history yet.";
  const readOnly = (raw: string) => `Error: "${raw}" is read-only. Only ${MAIN} (the project) can be changed. To bring a file out of a snapshot, use copy_path with the snapshot path as the source.`;
  const shown = (v: VPath) => (v.kind === "main" ? v.path : v.kind === "snapshot" ? `/workspace-${v.ref}${v.rest ? "/" + v.rest : ""}` : v.kind === "index" ? INDEX : "/");

  /** A path in the project that a tool is about to change. */
  const mainPath = (raw: string): { path: string } | { err: string } => {
    const v = parseVPath(raw);
    if ("error" in v) return { err: `Error: ${v.error}` };
    if (v.kind !== "main") return { err: readOnly(raw) };
    return v.path ? { path: v.path } : { err: `Error: "${raw}" is the project folder itself.` };
  };

  type Source = { data: FileData } | { error: string };
  /** A file of the project, a file of a snapshot, or the history map. */
  async function readSource(raw: string): Promise<Source> {
    const v = parseVPath(raw);
    if ("error" in v) return { error: v.error };
    switch (v.kind) {
      case "index": indexRead = true; return { data: history ? history.index() : renderIndex([], null, false) };
      case "root": return { error: `"/" is a folder: use list_files.` };
      case "snapshot": {
        if (!history) return { error: noHistory.slice(7) };
        if (!indexRead) return { error: needIndex.slice(7) };
        if (!v.rest) return { error: `"${raw}" is a folder: use list_files.` };
        const d = await history.read(v.ref, v.rest);
        return d === null ? { error: `there is no "${v.rest}" in snapshot ${v.ref} (or there is no such snapshot). List it with list_files.` } : { data: d };
      }
      case "main": {
        if (!v.path) return { error: `"${raw}" is a folder: use list_files.` };
        const d = ws.readData(v.path);
        return d === null ? { error: `"${v.path}" does not exist.` } : { data: d };
      }
    }
  }
  const readTextSource = async (raw: string): Promise<{ text: string } | { error: string }> => {
    const r = await readSource(raw);
    if ("error" in r) return { error: `Error: ${r.error}` };
    if (typeof r.data === "string") return { text: r.data };
    const e = extOf(raw.trim());
    return e === "pdf" || e === "docx" ? documentText(raw.trim(), e, r.data) : { error: `Error: "${raw}" is a binary file. Use view_file for pictures.` };
  };
  /** The text of a PDF or Word document, so that read_file can give any part of it. */
  async function documentText(p: string, e: "pdf" | "docx", bytes: Uint8Array): Promise<{ text: string } | { error: string }> {
    let text: string;
    try { text = e === "pdf" ? await (await import("./pdfText")).pdfToText(bytes, 50) : await (await import("./attachments")).docxToText(bytes); }
    catch { return { error: `Error: "${p}" could not be read as a ${e.toUpperCase()}.` }; }
    return text.trim() ? { text } : { error: `Error: no text could be read from "${p}"${e === "pdf" ? " (it may be a scan)" : ""}.` };
  }

  type Plan = { files: { rel: string; read: () => Promise<FileData | null> }[]; dirs: string[] };
  /** Every file (and empty folder) a copy or move of `v` involves. Reading is done later, one file at a time. */
  async function plan(v: VPath): Promise<Plan | { error: string }> {
    if (v.kind === "snapshot") {
      if (!history) return { error: noHistory };
      if (!indexRead) return { error: needIndex };
      const all = history.files(v.ref);
      if (!all) return { error: `Error: there is no snapshot "${v.ref}". See ${INDEX}.` };
      const hit = all.filter((f) => v.rest === "" || under(f.path, v.rest));
      return { files: hit.map((f) => ({ rel: v.rest === "" ? "/" + f.path : f.path.slice(v.rest.length), read: () => history.read(v.ref, f.path) })), dirs: [] };
    }
    if (v.kind !== "main" || !v.path) return { error: `Error: pick a file or folder of the project or of a snapshot.` };
    const hit = ws.files().filter((f) => under(f.path, v.path));
    const dirs = ws.dirs().filter((d) => d !== v.path && under(d, v.path)).map((d) => d.slice(v.path.length));
    return { files: hit.map((f) => ({ rel: f.path.slice(v.path.length), read: async () => ws.readData(f.path) })), dirs };
  }
  const exists = (p: string) => ws.files().some((f) => under(f.path, p)) || ws.dirs().includes(p);
  const parentsOf = (p: string) => { const out: string[] = []; for (let i = p.indexOf("/"); i !== -1; i = p.indexOf("/", i + 1)) out.push(p.slice(0, i)); return out; };
  const blocker = (dst: string) => parentsOf(dst).find((d) => ws.readData(d) !== null);

  /** Copies (and, for a move, then deletes) a file or folder. Shared by copy_path and move_path. */
  async function transfer(from: string, to: string, move: boolean): Promise<string> {
    const s = parseVPath(from);
    if ("error" in s) return `Error: ${s.error}`;
    const d = mainPath(to);
    if ("err" in d) return d.err;
    if (move && s.kind !== "main") return readOnly(from);
    const p = await plan(s);
    if ("error" in p) return p.error;
    const src = shown(s), dst = d.path;
    if (s.kind === "main") {
      if (src === dst) return "Error: the source and the destination are the same.";
      if (under(dst, src)) return "Error: a folder cannot be placed inside itself.";
    }
    if (!p.files.length && !p.dirs.length && !(s.kind === "main" && ws.dirs().includes(s.path))) return `Error: "${src}" does not exist or is empty.`;
    if (p.files.length > MAX_FILES_PER_OP) return `Error: too many files (${p.files.length}; the limit is ${MAX_FILES_PER_OP}).`;
    if (exists(dst)) return `Error: "${dst}" already exists. Pick another name, or delete it first.`;
    const b = blocker(dst);
    if (b) return `Error: "${b}" is a file, so "${dst}" cannot be placed inside it.`;
    let n = 0;
    for (const f of p.files) {
      const data = await f.read();
      if (data === null) return `Error: could not read "${src}${f.rel}".`;
      await ws.writeData(f.rel.startsWith("/") && s.kind === "snapshot" && s.rest === "" ? `${dst}${f.rel}` : dst + f.rel, data);
      n++;
    }
    for (const dir of p.dirs) await ws.createDir(dst + dir);
    if (p.files.length === 0 && p.dirs.length === 0) await ws.createDir(dst);
    if (move) await ws.remove(s.kind === "main" ? s.path : "");
    const what = `${n} file${n === 1 ? "" : "s"}`;
    return move
      ? `OK: moved ${src} to ${dst} (${what}). Links and imports that used the old path were NOT updated: search for "${src}" and fix them.`
      : `OK: copied ${src} to ${dst} (${what}).`;
  }

  const tools: ToolSet = {
    list_files: tool({
      description: `List files and folders with their size. Without \`path\` it lists the project (${MAIN}). Give a folder to list just that. "/" shows the project and the read-only snapshots of its history; read ${INDEX} to learn what the snapshots are.`,
      inputSchema: z.object({ path: z.string().optional().describe("A folder: a project folder, \"/\", or /workspace-<id> (after reading /timeline.json)") }),
      execute: safe(({ path }) => {
        const raw = (path ?? "").trim();
        if (!raw || raw === ".") return `Entry file: ${ws.entry()}\n${listProject("")}${history && history.entries().length ? `\n\nEarlier states of the project exist as read-only snapshots (see "/"; read ${INDEX} first).` : ""}`;
        const v = parseVPath(raw);
        if ("error" in v) return `Error: ${v.error}`;
        if (v.kind === "index") return `${INDEX} is a file: read it with read_file.`;
        if (v.kind === "root") {
          const rows = (history?.entries() ?? []).slice(0, 60).map((e) => `/workspace-${e.ref}/${e.head ? "  (current snapshot)" : ""}`);
          return [`${MAIN}/  (the project, writable: plain relative paths mean the same place)`, ...rows, `${INDEX}  (the map of the history: read it before opening a snapshot, the ids are meaningless without it)`].join("\n");
        }
        if (v.kind === "snapshot") {
          if (!history) return noHistory;
          if (!indexRead) return needIndex;
          const all = history.files(v.ref);
          if (!all) return `Error: there is no snapshot "${v.ref}". See ${INDEX}.`;
          const hit = all.filter((f) => v.rest === "" || under(f.path, v.rest));
          if (!hit.length) return `Error: nothing at "${raw}".`;
          return hit.slice(0, MAX_LISTED).map((f) => `/workspace-${v.ref}/${f.path}  (${kb(f.size)})`).join("\n") + (hit.length > MAX_LISTED ? `\n… and ${hit.length - MAX_LISTED} more` : "");
        }
        if (v.path && !exists(v.path)) return `Error: "${v.path}" does not exist.`;
        return listProject(v.path);
      }),
    }),

    read_file: tool({
      description: `Read a text file, or the text of a PDF or Word document. Lines are printed as \`<number><TAB><text>\`; the numbers are NOT part of the file. Long files are cut: use start_line/end_line to read more. Besides the project, ${INDEX} (the map of the history) and files of snapshots (/workspace-<id>/...) can be read.`,
      inputSchema: z.object({
        path: z.string().describe("A project path such as main.typ, /timeline.json, or /workspace-<id>/main.typ"),
        start_line: z.number().int().min(1).optional(),
        end_line: z.number().int().min(1).optional(),
      }),
      execute: safe(async ({ path, start_line, end_line }) => {
        const r = await readTextSource(path);
        if ("error" in r) return r.error;
        const isIndex = path.trim() === INDEX;
        const all = splitLines(r.text);
        const from = Math.max(1, start_line ?? 1);
        let to = Math.min(all.length, end_line ?? all.length);
        let slice = all.slice(from - 1, to);
        let cut = false;
        const maxLines = isIndex ? 1000 : MAX_READ_LINES, maxChars = isIndex ? 60_000 : MAX_READ_CHARS;
        if (slice.length > maxLines) { slice = slice.slice(0, maxLines); cut = true; }
        let body = numbered(slice, from);
        if (body.length > maxChars) { body = body.slice(0, maxChars); cut = true; }
        to = from + slice.length - 1;
        return `${path.trim()} (${all.length} lines), showing ${from}-${to}${cut ? " (cut: ask for a later range)" : ""}\n${body}`;
      }),
    }),

    search: tool({
      description: "Search the text files of the project. Plain text by default (case-insensitive); set regex to use a regular expression. To search one snapshot of the history give path /workspace-<id> (after reading /timeline.json).",
      inputSchema: z.object({ query: z.string().min(1), regex: z.boolean().optional(), path: z.string().optional().describe("Only files whose path contains this text, or a snapshot folder") }),
      execute: safe(async ({ query, regex, path }) => {
        const re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const hits: string[] = [];
        const scan = (name: string, text: string) => { const lines = splitLines(text); for (let i = 0; i < lines.length && hits.length < MAX_HITS; i++) if (re.test(lines[i])) hits.push(`${name}:${i + 1}: ${lines[i].trim().slice(0, 160)}`); };
        const v = path ? parseVPath(path) : null;
        if (v && "error" in v) return `Error: ${v.error}`;
        if (v && v.kind === "snapshot") {
          if (!history) return noHistory;
          if (!indexRead) return needIndex;
          const all = history.files(v.ref);
          if (!all) return `Error: there is no snapshot "${v.ref}". See ${INDEX}.`;
          for (const f of all.filter((x) => (v.rest === "" || under(x.path, v.rest)) && TEXT_EXT.test(x.path)).slice(0, 200)) {
            if (hits.length >= MAX_HITS) break;
            const d = await history.read(v.ref, f.path);
            if (typeof d === "string") scan(`/workspace-${v.ref}/${f.path}`, d);
          }
        } else {
          const only = v && v.kind === "main" ? v.path : path && !v ? path : "";
          for (const f of ws.files()) {
            if (!f.text || (only && !f.path.includes(only)) || hits.length >= MAX_HITS) continue;
            scan(f.path, ws.readText(f.path) ?? "");
          }
        }
        return hits.length ? hits.join("\n") + (hits.length >= MAX_HITS ? "\n(more results omitted)" : "") : "No matches.";
      }),
    }),

    diff_files: tool({
      description: "Compare two text files and show the lines that differ. Either side may be a file of a snapshot, e.g. a=/workspace-<id>/main.typ b=main.typ (after reading /timeline.json).",
      inputSchema: z.object({ a: z.string(), b: z.string() }),
      execute: safe(async ({ a, b }) => {
        const ra = await readTextSource(a), rb = await readTextSource(b);
        if ("error" in ra) return ra.error;
        if ("error" in rb) return rb.error;
        return unifiedDiff(ra.text, rb.text, a.trim(), b.trim());
      }),
    }),

    edit_file: tool({
      description: "Replace text in an existing file of the project. old_str must match the file exactly (whitespace included) and be unique, unless replace_all is true. Do not include the line numbers printed by read_file.",
      inputSchema: z.object({ path: z.string(), old_str: z.string().min(1), new_str: z.string(), replace_all: z.boolean().optional() }),
      execute: safe(async ({ path, old_str, new_str, replace_all }) => {
        if (new_str.length > MAX_CHUNK_CHARS) return tooBig(new_str.length);
        const m = mainPath(path);
        if ("err" in m) return m.err;
        const p = m.path;
        const text = ws.readText(p);
        if (text === null) return `Error: "${p}" does not exist or is not a text file. Use write_file to create it.`;
        if (old_str === new_str) return "Error: old_str and new_str are identical.";
        const n = countOf(text, old_str);
        if (n === 0) {
          const squash = (s: string) => s.replace(/\s+/g, " ").trim();
          return squash(text).includes(squash(old_str))
            ? `Error: old_str was not found exactly, but a match exists that differs in whitespace. Read the file again and copy the exact text (indentation and line breaks).`
            : `Error: old_str was not found in "${p}". The file may have changed: read it again.`;
        }
        if (n > 1 && !replace_all) return `Error: old_str appears ${n} times in "${p}". Add more surrounding text to make it unique, or set replace_all.`;
        const at = text.indexOf(old_str);
        const next = replace_all ? text.split(old_str).join(new_str) : text.slice(0, at) + new_str + text.slice(at + old_str.length);
        await ws.writeText(p, next);
        const firstLine = text.slice(0, at).split("\n").length;
        const lines = splitLines(next);
        const from = Math.max(1, firstLine - 2), to = Math.min(lines.length, firstLine + new_str.split("\n").length + 1);
        return `OK: edited ${p}${n > 1 ? ` (${n} places)` : ""}. Lines now:\n${numbered(lines.slice(from - 1, to), from)}`;
      }),
    }),

    write_file: tool({
      description: `Create a text file (missing folders are created), or replace a whole file. At most ${MAX_CHUNK_CHARS} characters: for anything long write only the skeleton with section markers, then use fill_section. Prefer edit_file for changes to existing files.`,
      inputSchema: z.object({ path: z.string(), content: z.string() }),
      execute: safe(async ({ path, content }) => {
        const m = mainPath(path);
        if ("err" in m) return m.err;
        const p = m.path;
        if (!TEXT_EXT.test(p)) return `Error: only text files can be written (${TEXT_EXT.source}).`;
        if (content.length > MAX_CHUNK_CHARS) return tooBig(content.length);
        if (ws.dirs().includes(p)) return `Error: "${p}" is a folder.`;
        const b = blocker(p);
        if (b) return `Error: "${b}" is a file, so "${p}" cannot be placed inside it.`;
        const existed = ws.files().some((f) => f.path === p);
        if (existed && ws.readText(p) === null) return `Error: "${p}" is a binary file and cannot be overwritten.`;
        await ws.writeText(p, content);
        return `OK: ${existed ? "replaced" : "created"} ${p} (${splitLines(content).length} lines).`;
      }),
    }),

    ...(memory ? {
      remember: tool({
        description: "Save one short note for later work. kind: fact (about the document or project: names, terms, decisions), preference (how the user wants things), lesson (a mistake and what works instead). scope: project (default), or global for what holds in every project. Never store secrets.",
        inputSchema: z.object({ note: z.string().min(3).max(MAX_NOTE_CHARS), kind: z.enum(["fact", "preference", "lesson"]), scope: z.enum(["project", "global"]).optional() }),
        execute: safe(({ note, kind, scope }) => memory.add(note, kind, scope)),
      }),
      forget: tool({
        description: "Remove a note that is wrong or outdated. `text` must match exactly one note of that scope.",
        inputSchema: z.object({ text: z.string().min(1), scope: z.enum(["project", "global"]).optional() }),
        execute: safe(({ text, scope }) => memory.forget(text, scope)),
      }),
    } : {}),

    ...(widgets && ws.show ? {
      show_file: tool({
        description: "Give the user a small button in the chat that opens a file of the project, so they do not have to look for it in the file tree. mode \"open\" (active): the file also opens in the editor right away; use it when they have to read, review or approve it now (a plan) or asked to see it, at most once per answer. mode \"button\" (passive): nothing opens until they click; use it for files they may want to look at, one call per file, as many as are useful.",
        inputSchema: z.object({ path: z.string(), mode: z.enum(["open", "button"]), line: z.number().int().min(1).optional().describe("Line to jump to in a text file") }),
        execute: safe(async ({ path, mode, line }) => {
          const m = mainPath(path);
          if ("err" in m) return m.err.includes("read-only") ? "Error: only files of the project can be shown, not snapshots." : m.err;
          if (ws.readData(m.path) === null) return `Error: "${m.path}" is not a file of the project.`;
          if (mode === "button") return `OK: the chat now has a button that opens ${m.path}.`;
          await ws.show!(m.path, line);
          return `OK: ${m.path} is open in the editor.`;
        }),
      }),
    } : {}),

    ...(widgets ? {
      show_widget: tool({
        description: "Show your own interactive HTML inside the chat: choices, a form, a plan with buttons, a comparison, a preview, a small tool. Body content only; the app's stylesheet is already applied; scripts and internet work. A click on [data-send=\"text\"] sends that text as the user's next message, [data-open=\"path\"] opens a file, and a submitted <form> comes back as <form_data>. See the html-authoring skill.",
        inputSchema: z.object({ title: z.string().min(1), html: z.string().min(1) }),
        execute: async ({ html }) => (html.length > MAX_CHUNK_CHARS ? `Error: a widget may have at most ${MAX_CHUNK_CHARS} characters. Make it smaller, or write an .html file.` : "OK: the user sees it. What they click arrives as their next message, so do not wait or repeat its content."),
      }),
    } : {}),

    fill_section: tool({
      description: "Replace one `@section:<name>` marker line of a skeleton with the content of that section. Set more=true when the section continues in a later call: the marker is then kept after what you wrote.",
      inputSchema: z.object({ path: z.string(), section: z.string().min(1), content: z.string(), more: z.boolean().optional() }),
      execute: safe(async ({ path, section, content, more }) => {
        if (content.length > MAX_CHUNK_CHARS) return tooBig(content.length);
        const m = mainPath(path);
        if ("err" in m) return m.err;
        const text = ws.readText(m.path);
        if (text === null) return `Error: "${m.path}" does not exist or is not a text file.`;
        const next = fillMarker(text, section, content, more);
        if (next === null) return `Error: no marker "@section:${section}" in "${m.path}". Markers there: ${markersOf(text).join(", ") || "(none)"}.`;
        if (next.length > MAX_WRITE_CHARS) return `Error: the file would be too long (max ${MAX_WRITE_CHARS} characters).`;
        await ws.writeText(m.path, next);
        const left = markersOf(next);
        return `OK: filled "${section}" in ${m.path}.${left.length ? ` Open sections: ${left.join(", ")}.` : " No open section is left."}`;
      }),
    }),

    create_dir: tool({
      description: "Create a folder in the project (and its parents).",
      inputSchema: z.object({ path: z.string() }),
      execute: safe(async ({ path }) => {
        const m = mainPath(path);
        if ("err" in m) return m.err;
        const p = m.path;
        const b = blocker(p) ?? (ws.readData(p) !== null ? p : undefined);
        if (b) return `Error: "${b}" is a file.`;
        if (ws.dirs().includes(p)) return `"${p}" already exists.`;
        await ws.createDir(p);
        return `OK: created folder ${p}.`;
      }),
    }),

    delete_path: tool({
      description: "Delete a file of the project, or a folder with everything in it. The user can bring it back from the history, but be sure it is what was asked.",
      inputSchema: z.object({ path: z.string() }),
      execute: safe(async ({ path }) => {
        const m = mainPath(path);
        if ("err" in m) return m.err;
        const p = m.path;
        if (!exists(p)) return `Error: "${p}" does not exist.`;
        const n = ws.files().filter((f) => under(f.path, p)).length;
        await ws.remove(p);
        return `OK: deleted ${p} (${n} file${n === 1 ? "" : "s"}).${p === ws.entry() ? " It was the entry file of the preview." : ""}`;
      }),
    }),

    move_path: tool({
      description: "Move or rename a file or folder of the project. The destination must not exist. Links and imports that point to the old path are not updated.",
      inputSchema: z.object({ from: z.string(), to: z.string() }),
      execute: safe(({ from, to }) => transfer(from, to, true)),
    }),

    copy_path: tool({
      description: "Copy a file or folder (binary files included) into the project. The source may be a file or folder of a snapshot, e.g. /workspace-<id>/main.typ: this is how an old version is brought back (read /timeline.json first). The destination must not exist.",
      inputSchema: z.object({ from: z.string(), to: z.string() }),
      execute: safe(({ from, to }) => transfer(from, to, false)),
    }),

    view_file: tool({
      description: "Look at a picture (PNG, JPEG, GIF, WebP), or read a PDF or Word document as text. Works on the project and on snapshots. Pictures are only available when the model can see them.",
      inputSchema: z.object({ path: z.string() }),
      execute: safe<{ path: string }, string | ImageResult>(async ({ path }) => {
        const r = await readSource(path);
        if ("error" in r) return `Error: ${r.error}`;
        const p = path.trim(), e = extOf(p);
        if (typeof r.data === "string") return `Error: "${p}" is a text file${e === "svg" ? " (an SVG cannot be rendered here, read its source)" : ""}: use read_file.`;
        const bytes = r.data;
        if (e in IMAGE_TYPES) {
          if (!caps.images) return "Error: this model cannot look at pictures. Ask the user to describe it, or to switch on picture support for the model in Settings → AI.";
          if (bytes.byteLength > MAX_IMAGE_BYTES * 3) return `Error: the picture is too large (${kb(bytes.byteLength)}).`;
          let out = bytes, type = IMAGE_TYPES[e], note = "";
          const small = await resize?.(bytes, type);
          if (small) { out = small.bytes; type = small.mediaType; note = `, ${small.note}`; }
          if (out.byteLength > MAX_IMAGE_BYTES) return `Error: the picture is too large (${kb(out.byteLength)}).`;
          return { summary: `Picture ${p} (${kb(bytes.byteLength)}${note})`, mediaType: type, base64: toBase64(out) };
        }
        if (e === "pdf" || e === "docx") {
          const doc = await documentText(p, e, bytes);
          if ("error" in doc) return doc.error;
          return doc.text.length > MAX_DOC_CHARS ? doc.text.slice(0, MAX_DOC_CHARS) + "\n…(cut: use read_file with start_line)" : doc.text;
        }
        return `Error: "${p}" is a ${e || "binary"} file; only pictures, PDFs and Word documents can be viewed.`;
      }),
      // The model sees the picture itself; everything else is plain text.
      toModelOutput: ({ output }) => isImageResult(output)
        ? { type: "content", value: [{ type: "text", text: output.summary }, { type: "file", mediaType: output.mediaType, data: { type: "data", data: output.base64 } }] }
        : { type: String(output).startsWith("Error:") ? "error-text" : "text", value: String(output) },
    }),

    list_fonts: tool({
      description: "List the fonts the compiler has (family and styles). Check it before choosing a `font:`.",
      inputSchema: z.object({ query: z.string().optional().describe("Only families whose name contains this") }),
      execute: safe(({ query }) => formatFonts(describeFonts(), query)),
    }),

    compile: tool({
      description: "Compile the project and report the errors and warnings (with the offending source line). Call it after editing to verify.",
      inputSchema: z.object({}),
      execute: safe(async () => formatReport(await ws.compile(), ws)),
    }),

    search_packages: tool({
      description: "Search the Typst package index (offline copy). Returns package names with their latest version; use it to find a correct `@preview/name:version` or a template.",
      inputSchema: z.object({ query: z.string().min(1).describe("Short English words, e.g. cv, slides, thesis"), templates_only: z.boolean().optional() }),
      execute: safe(async ({ query, templates_only }) => {
        const hits = (await services.searchPackages(query, templates_only)).slice(0, 8);
        return hits.length ? hits.map((h) => `@preview/${h.name}:${h.version}${h.template ? " [template]" : ""} - ${h.description.slice(0, 140)}${h.thumbnail ? `\n  preview image: ${h.thumbnail}` : ""}`).join("\n") : "No package found.";
      }),
    }),

    ...(services.templateFiles ? {
      apply_template: tool({
        description: "Start the project from a template package (like `typst init`): copies its starting files into the project and makes its entry file the preview's. It never replaces a file the user has; if names collide give `folder`. Afterwards read the files and put the real content into them.",
        inputSchema: z.object({ name: z.string().describe("Package name without namespace"), folder: z.string().optional().describe("Copy into this folder instead of the project root") }),
        execute: safe(async ({ name, folder }) => {
          const clean = name.replace(/^@?preview\//, "").split(":")[0];
          const dir = folder?.trim() ? cleanPath(folder) : "";
          if (dir === null) return `Error: "${folder}" is not a folder of the project.`;
          const source = await services.templateFiles!(clean);
          if (!source) return `Error: "${clean}" is unknown or has no template.`;
          const at = (p: string) => (dir ? `${dir}/${p}` : p);
          // The sample text of a new project is not the user's work: a template may take its place.
          const fresh = ws.readText(DEFAULT_MAIN_FILE) === DEFAULT_MAIN;
          const clash = source.files.map((f) => at(f.path)).filter((p) => ws.readData(p) !== null && !(fresh && p === DEFAULT_MAIN_FILE));
          if (clash.length) return `Error: these files already exist: ${clash.slice(0, 10).join(", ")}. Give another \`folder\`.`;
          for (const f of source.files) await ws.writeData(at(f.path), decodeFile(f.path, f.data));
          if (fresh && !dir && !source.files.some((f) => f.path === DEFAULT_MAIN_FILE)) await ws.remove(DEFAULT_MAIN_FILE);
          if (!dir || fresh) ws.setEntry?.(at(source.entrypoint));
          return `OK: applied @preview/${clean}:${source.version}. Entry file: ${at(source.entrypoint)}. Files: ${source.files.map((f) => at(f.path)).slice(0, 40).join(", ")}.`;
        }),
      }),
    } : {}),

    read_package_readme: tool({
      description: "Read the README of a package (to learn its API).",
      inputSchema: z.object({ name: z.string().describe("Package name without namespace, e.g. cetz"), version: z.string().optional() }),
      execute: safe(async ({ name, version }) => {
        const text = await services.packageReadme(name.replace(/^@?preview\//, ""), version);
        if (text === null) return `Error: no README available for "${name}"${version ? `:${version}` : ""} (unknown package or offline).`;
        return text.length > MAX_README ? text.slice(0, MAX_README) + "\n…(cut)" : text;
      }),
    }),

    list_package_files: tool({
      description: "List the files of one package version (its whole source: code, templates, examples, assets). Call it before read_package_file to get the exact paths.",
      inputSchema: z.object({ name: z.string().describe("Package name without namespace, e.g. cetz"), version: z.string().optional() }),
      execute: safe(async ({ name, version }) => {
        const clean = name.replace(/^@?preview\//, "");
        const files = await services.packageFiles(clean, version);
        if (files === null) return `Error: no file list for "${clean}"${version ? `:${version}` : ""} (unknown package or version, or offline).`;
        const sorted = [...files].sort((a, b) => a.localeCompare(b));
        return sorted.slice(0, MAX_LISTED).join("\n") + (sorted.length > MAX_LISTED ? `\n… and ${sorted.length - MAX_LISTED} more` : "");
      }),
    }),

    read_package_file: tool({
      description: "Read one file of a package version (source code, examples, typst.toml, …) to learn its exact API. Text files only; get exact paths from list_package_files.",
      inputSchema: z.object({
        name: z.string().describe("Package name without namespace, e.g. cetz"),
        version: z.string().optional().describe("Leave out for the latest version"),
        path: z.string().describe("Path inside the package, e.g. src/lib.typ"),
      }),
      execute: safe(async ({ name, version, path }) => {
        const clean = name.replace(/^@?preview\//, "");
        const p = path.trim().replace(/^\.?\/+/, "");
        if (!p || p.endsWith("/") || p.split("/").some((s) => s === ".." || s === "")) return `Error: "${path}" is not a file path inside the package.`;
        const text = await services.packageFile(clean, version, p);
        if (text === null) return `Error: there is no "${p}" in ${clean}${version ? `:${version}` : ""}. Call list_package_files for the exact paths.`;
        const lines = splitLines(text);
        const body = lines.slice(0, MAX_READ_LINES).map((l, i) => `${i + 1}\t${l}`).join("\n");
        const cut = [
          lines.length > MAX_READ_LINES ? `\n… (${lines.length - MAX_READ_LINES} more lines)` : "",
          text.length > MAX_READ_CHARS ? `\n…(cut)` : "",
        ].join("");
        return body.slice(0, MAX_READ_CHARS) + cut;
      }),
    }),

    read_skill: tool({
      description: "Read a skill (expert reference). Give `file` to read one of its reference files.",
      inputSchema: z.object({ name: z.string(), file: z.string().optional() }),
      execute: safe(({ name, file }) => readSkill(skills, name, file)),
    }),
  };

  /** Files and folders under `prefix` ("" = everything), one per line. */
  function listProject(prefix: string): string {
    const rows: [string, string][] = [];
    for (const f of ws.files()) if (!prefix || under(f.path, prefix)) {
      const t = f.text ? ws.readText(f.path) : null;
      rows.push([f.path, `${f.path}  (${t !== null ? `${splitLines(t).length} lines` : `${kb(f.size)}, binary`})`]);
    }
    for (const d of ws.dirs()) if (!prefix ? true : d !== prefix && under(d, prefix)) rows.push([d, `${d}/`]);
    rows.sort((a, b) => a[0].localeCompare(b[0]));
    const shown = rows.slice(0, MAX_LISTED).map((r) => r[1]);
    return (shown.join("\n") || "(empty)") + (rows.length > MAX_LISTED ? `\n… and ${rows.length - MAX_LISTED} more` : "");
  }

  if (finish) tools.finish_task = tool({
    description: "End the run. Call it exactly once, after your last compile. status \"gave_up\" means part of the task could not be done safely.",
    inputSchema: z.object({
      status: z.enum(["done", "gave_up"]),
      summary: z.string().describe("One or two short sentences for the user: what you changed, or what is left and why."),
    }),
    execute: () => "Recorded.",
  });
  return tools;
}
