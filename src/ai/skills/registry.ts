import { parseFrontmatter } from "./frontmatter";

export type AgentMode = "debug" | "chat" | "generate";

export interface Skill {
  name: string;
  description: string;
  license: string;
  metadata: Record<string, string>;
  /** SKILL.md without the front matter. */
  body: string;
  /** Extra files of the skill folder, keyed by path inside it (e.g. "references/math.md"). */
  refs: Record<string, string>;
  /** Modes in which the app loads the skill by itself (metadata `auto-load`). */
  autoModes: string[];
  /** Compiler messages that make the app load the skill (metadata `auto-load-errors`, a regular expression). */
  autoErrors: RegExp | null;
}

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `files`: path -> text, e.g. "./typst-syntax/SKILL.md" and "./typst-syntax/references/math.md". */
export function buildSkills(files: Record<string, string>): Skill[] {
  const folders = new Map<string, Record<string, string>>();
  for (const [path, text] of Object.entries(files)) {
    const parts = path.replace(/^\.\//, "").split("/");
    if (parts.length < 2) continue;
    const dir = parts[0];
    (folders.get(dir) ?? folders.set(dir, {}).get(dir)!)[parts.slice(1).join("/")] = text;
  }
  const skills: Skill[] = [];
  for (const [dir, content] of folders) {
    const main = content["SKILL.md"];
    if (main === undefined) continue;
    const { data, body } = parseFrontmatter(main);
    const name = typeof data.name === "string" ? data.name : "";
    const description = typeof data.description === "string" ? data.description : "";
    if (!NAME_RE.test(name) || name.length > 64) throw new Error(`Skill "${dir}": invalid name "${name}"`);
    if (name !== dir) throw new Error(`Skill "${dir}": the name "${name}" must match its folder`);
    if (!description || description.length > 1024) throw new Error(`Skill "${name}": the description is required and at most 1024 characters`);
    const metadata = typeof data.metadata === "object" ? data.metadata : {};
    const refs = Object.fromEntries(Object.entries(content).filter(([p]) => p !== "SKILL.md"));
    let autoErrors: RegExp | null = null;
    if (metadata["auto-load-errors"]) autoErrors = new RegExp(metadata["auto-load-errors"], "i");
    skills.push({
      name, description, license: typeof data.license === "string" ? data.license : "", metadata, body, refs,
      autoModes: (metadata["auto-load"] ?? "").split(",").map((s) => s.trim()).filter(Boolean), autoErrors,
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/** The "name: description" lines that tell the model which skills exist. */
export const skillIndex = (skills: Skill[]) => skills.map((s) => `- ${s.name}: ${s.description}`).join("\n");

/** Skills the app puts in front of the model without being asked: by mode, or because a compiler message matches. */
export function autoSkills(skills: Skill[], mode: AgentMode, messages: string[] = []): Skill[] {
  return skills.filter((s) => s.autoModes.includes(mode) || (s.autoErrors !== null && messages.some((m) => s.autoErrors!.test(m))));
}

/** A skill as the model sees it: the body plus the list of reference files it may read. */
export function renderSkill(s: Skill): string {
  const refs = Object.keys(s.refs);
  const more = refs.length ? `\n\nReference files (read with read_skill name="${s.name}" file="..."): ${refs.join(", ")}` : "";
  return `<skill name="${s.name}">\n${s.body}${more}\n</skill>`;
}

/** What the `read_skill` tool returns. Errors start with "Error:". */
export function readSkill(skills: Skill[], name: string, file?: string): string {
  const s = skills.find((x) => x.name === name);
  if (!s) return `Error: no skill named "${name}". Available: ${skills.map((x) => x.name).join(", ")}.`;
  if (!file || file === "SKILL.md") return renderSkill(s);
  const key = file.replace(/^\.\//, "");
  const text = s.refs[key];
  return text === undefined ? `Error: skill "${name}" has no file "${file}". Files: ${Object.keys(s.refs).join(", ") || "(none)"}.` : text;
}
