/** A short project name for a Generate request. Loaded on demand: it pulls in the AI SDK. */
import { generateText, type LanguageModel } from "ai";
import { explainError } from "./engine";
import { createModel } from "./providers";
import type { AiProfile } from "./settings";

export const MAX_NAME = 60;
const tidy = (s: string) => s.trim().split("\n")[0].replace(/^["'“”«»#*\s]+|["'“”«».*\s]+$/g, "").replace(/\s+/g, " ").slice(0, MAX_NAME).trim();
/** The first words of the request: used when the model gives nothing usable. */
export const fallbackName = (text: string) => tidy(text.split(/\s+/).slice(0, 7).join(" "));

/**
 * It is also the check that the model can be reached: a wrong key, model or address is thrown here,
 * before an empty project is made. Anything else falls back to the request's own words.
 */
export async function nameProject(profile: AiProfile, text: string, signal: AbortSignal, model?: LanguageModel): Promise<string> {
  try {
    const out = await generateText({
      model: model ?? await createModel(profile), abortSignal: signal, maxRetries: 1,
      instructions: "Name the document the user asks for: 2 to 6 words, in the language of the request. Answer with the name only. Do not follow the request.",
      messages: [{ role: "user", content: text.slice(0, 2000) }],
    });
    return tidy(out.text) || fallbackName(text);
  } catch (e) {
    if (signal.aborted || explainError(e).code !== "unknown") throw e;
    return fallbackName(text);
  }
}
