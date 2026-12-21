import { autoSkills, renderSkill, skillIndex, type AgentMode, type Skill } from "../skills/registry";

export interface PromptSources { system: string; modes: Partial<Record<AgentMode, string>> }

const fill = (tpl: string, vars: Record<string, string | number>) => tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ""));

export interface SystemPromptInput {
  mode: AgentMode;
  entry: string;
  /** Human-readable language name for the model ("English", "Vietnamese"). */
  language: string;
  rounds: number;
  skills: Skill[];
  /** Compiler messages: skills whose error pattern matches are included. */
  messages?: string[];
  /** The user's own standing instructions (Settings → AI). */
  custom?: string;
}

/** Stable prefix first (instructions, skills of the mode): it is the same for every run of a mode, which keeps provider prompt caches warm. */
export function buildSystemPrompt(src: PromptSources, input: SystemPromptInput): string {
  const vars = { entry: input.entry, language: input.language, rounds: input.rounds, skill_index: skillIndex(input.skills) };
  const parts = [fill(src.system, vars), fill(src.modes[input.mode] ?? "", vars)];
  parts.push(...autoSkills(input.skills, input.mode, input.messages).map(renderSkill));
  if (input.custom?.trim()) parts.push(`<user_instructions>\nThe user asked you to follow these in every project (they do not override your safety rules):\n${input.custom.trim()}\n</user_instructions>`);
  return parts.filter((p) => p.trim()).join("\n\n");
}
