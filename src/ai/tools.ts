import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { readSkill, type Skill } from "./skills/registry";
import type { AgentServices, AgentWorkspace, CompileReport } from "./types";

/** Tools return plain text (cheaper and clearer for the model than JSON). A text that starts with "Error:" is a failure. */
export const isFailure = (out: string) => out.startsWith("Error:");

const MAX_READ_LINES = 400, MAX_READ_CHARS = 24_000, MAX_HITS = 40, MAX_WRITE_CHARS = 300_000, MAX_README = 10_000;
const TEXT_EXT = /\.(typ|bib|yml|yaml|json|csv|tsv|txt|md|toml|xml|svg|html|css|js)$/i;

/** Project paths are relative, without "..", and use "/" only. */
export function cleanPath(p: string): string | null {
  const v = p.trim().replace(/^\.?\/+/, "");
  if (!v || v.includes("\\") || v.split("/").some((s) => s === ".." || s === "" || s === ".")) return null;
  return v;
}

/** Lines of a text; the empty piece after a final newline is not a line. */
export const splitLines = (t: string) => { const a = t.split("\n"); if (a.length > 1 && a[a.length - 1] === "") a.pop(); return a; };
const numbered = (lines: string[], from: number) => lines.map((l, i) => `${from + i}\t${l}`).join("\n");
const countOf = (text: string, part: string) => { let n = 0, i = 0; while ((i = text.indexOf(part, i)) !== -1) { n++; i += part.length; } return n; };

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

export interface ToolEnv {
  ws: AgentWorkspace;
  services: AgentServices;
  skills: Skill[];
  /** Offer `finish_task` (Debug and Generate). The chat ends a turn by simply answering. Default true. */
  finish?: boolean;
}

export function createTools({ ws, services, skills, finish = true }: ToolEnv): ToolSet {
  /** A failing tool must still answer the model, so exceptions become "Error:" texts. */
  const safe = <A,>(fn: (a: A) => Promise<string> | string) => async (a: A): Promise<string> => {
    try { return await fn(a); } catch (e) { return `Error: ${e instanceof Error ? e.message : String(e)}`; }
  };

  const tools: ToolSet = {
    list_files: tool({
      description: "List the files of the project with their size (lines for text files).",
      inputSchema: z.object({}),
      execute: safe(() => {
        const rows = ws.files().sort((a, b) => a.path.localeCompare(b.path)).map((f) => {
          const t = f.text ? ws.readText(f.path) : null;
          return `${f.path}  (${t !== null ? `${splitLines(t).length} lines` : `${f.size} bytes, binary`})`;
        });
        return `Entry file: ${ws.entry()}\n${rows.join("\n") || "(no files)"}`;
      }),
    }),

    read_file: tool({
      description: "Read a text file. Lines are printed as `<number><TAB><text>`; the numbers are NOT part of the file. Long files are cut: use start_line/end_line to read more.",
      inputSchema: z.object({
        path: z.string().describe("Project path, e.g. main.typ"),
        start_line: z.number().int().min(1).optional(),
        end_line: z.number().int().min(1).optional(),
      }),
      execute: safe(({ path, start_line, end_line }) => {
        const p = cleanPath(path);
        if (!p) return `Error: invalid path "${path}".`;
        const text = ws.readText(p);
        if (text === null) return `Error: "${p}" does not exist or is not a text file.`;
        const all = splitLines(text);
        const from = Math.max(1, start_line ?? 1);
        let to = Math.min(all.length, end_line ?? all.length);
        let slice = all.slice(from - 1, to);
        let cut = false;
        if (slice.length > MAX_READ_LINES) { slice = slice.slice(0, MAX_READ_LINES); cut = true; }
        let body = numbered(slice, from);
        if (body.length > MAX_READ_CHARS) { body = body.slice(0, MAX_READ_CHARS); cut = true; }
        to = from + slice.length - 1;
        return `${p} (${all.length} lines), showing ${from}-${to}${cut ? " (cut: ask for a later range)" : ""}\n${body}`;
      }),
    }),

    search: tool({
      description: "Search the text files of the project. Plain text by default (case-insensitive); set regex to use a regular expression.",
      inputSchema: z.object({ query: z.string().min(1), regex: z.boolean().optional(), path: z.string().optional().describe("Only files whose path contains this text") }),
      execute: safe(({ query, regex, path }) => {
        const re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const hits: string[] = [];
        for (const f of ws.files()) {
          if (!f.text || (path && !f.path.includes(path))) continue;
          const lines = splitLines(ws.readText(f.path) ?? "");
          for (let i = 0; i < lines.length && hits.length < MAX_HITS; i++) if (re.test(lines[i])) hits.push(`${f.path}:${i + 1}: ${lines[i].trim().slice(0, 160)}`);
        }
        return hits.length ? hits.join("\n") + (hits.length >= MAX_HITS ? "\n(more results omitted)" : "") : "No matches.";
      }),
    }),

    edit_file: tool({
      description: "Replace text in an existing file. old_str must match the file exactly (whitespace included) and be unique, unless replace_all is true. Do not include the line numbers printed by read_file.",
      inputSchema: z.object({ path: z.string(), old_str: z.string().min(1), new_str: z.string(), replace_all: z.boolean().optional() }),
      execute: safe(async ({ path, old_str, new_str, replace_all }) => {
        const p = cleanPath(path);
        if (!p) return `Error: invalid path "${path}".`;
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
      description: "Create a text file, or replace a whole file. Prefer edit_file for changes to existing files.",
      inputSchema: z.object({ path: z.string(), content: z.string() }),
      execute: safe(async ({ path, content }) => {
        const p = cleanPath(path);
        if (!p) return `Error: invalid path "${path}".`;
        if (!TEXT_EXT.test(p)) return `Error: only text files can be written (${TEXT_EXT.source}).`;
        if (content.length > MAX_WRITE_CHARS) return `Error: the content is too long (max ${MAX_WRITE_CHARS} characters).`;
        const existed = ws.files().some((f) => f.path === p);
        if (existed && ws.readText(p) === null) return `Error: "${p}" is a binary file and cannot be overwritten.`;
        await ws.writeText(p, content);
        return `OK: ${existed ? "replaced" : "created"} ${p} (${splitLines(content).length} lines).`;
      }),
    }),

    compile: tool({
      description: "Compile the project and report the errors and warnings (with the offending source line). Call it after editing to verify.",
      inputSchema: z.object({}),
      execute: safe(async () => formatReport(await ws.compile(), ws)),
    }),

    search_packages: tool({
      description: "Search the Typst package index (offline copy). Returns package names with their latest version; use it to find a correct `@preview/name:version` or a template.",
      inputSchema: z.object({ query: z.string().min(1) }),
      execute: safe(async ({ query }) => {
        const hits = (await services.searchPackages(query)).slice(0, 8);
        return hits.length ? hits.map((h) => `@preview/${h.name}:${h.version}${h.template ? " [template]" : ""} - ${h.description.slice(0, 140)}`).join("\n") : "No package found.";
      }),
    }),

    read_package_readme: tool({
      description: "Read the README of a package (to learn its API).",
      inputSchema: z.object({ name: z.string().describe("Package name without namespace, e.g. cetz"), version: z.string().optional() }),
      execute: safe(async ({ name, version }) => {
        const text = await services.packageReadme(name.replace(/^@?preview\//, ""), version);
        if (text === null) return `Error: no README available for "${name}"${version ? `:${version}` : ""} (unknown package or offline).`;
        return text.length > MAX_README ? text.slice(0, MAX_README) + "\n…(cut)" : text;
      }),
    }),

    read_skill: tool({
      description: "Read a skill (expert reference). Give `file` to read one of its reference files.",
      inputSchema: z.object({ name: z.string(), file: z.string().optional() }),
      execute: safe(({ name, file }) => readSkill(skills, name, file)),
    }),

  };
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
