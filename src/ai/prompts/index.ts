import system from "./system.md?raw";
import debug from "./debug.md?raw";
import chat from "./chat.md?raw";
import generate from "./generate.md?raw";
import { buildSystemPrompt, type SystemPromptInput } from "./build";
import { SKILLS } from "../skills";

/** Add a mode by adding its markdown file here. */
const SOURCES = { system, modes: { debug, chat, generate: `${chat}\n\n${generate}` } };

export const systemPrompt = (input: Omit<SystemPromptInput, "skills">) => buildSystemPrompt(SOURCES, { ...input, skills: SKILLS });
