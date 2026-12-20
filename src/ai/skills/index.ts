import { buildSkills, type Skill } from "./registry";

/** Every skill folder is bundled as text: adding a folder with a SKILL.md is all it takes to add a skill. */
const files = import.meta.glob("./*/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export const SKILLS: Skill[] = buildSkills(files);
export * from "./registry";
