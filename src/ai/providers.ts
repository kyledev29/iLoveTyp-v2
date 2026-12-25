import type { LanguageModel } from "ai";
import { getAiSettings, type AiProfile, type Effort } from "./settings";

/**
 * Builds the model for a profile. The provider packages are loaded only now, so the editor does not pay for them
 * until the AI is used. Requests go straight from the browser to the provider: if the provider does not allow that
 * (CORS), the request fails and the user is told so; nothing tries to get around it.
 * Every call of the returned model asks for the reasoning effort chosen in the chat.
 */
export async function createModel(p: AiProfile, effort: Effort = getAiSettings().effort): Promise<LanguageModel> {
  const model = await providerModel(p, effort);
  if (effort === "provider-default") return model;
  const { wrapLanguageModel } = await import("ai");
  return wrapLanguageModel({ model, middleware: { specificationVersion: "v4", transformParams: async ({ params }) => ({ ...params, reasoning: effort }) } });
}

async function providerModel(p: AiProfile, effort: Effort) {
  const apiKey = p.apiKey.trim() || undefined, baseURL = p.baseUrl.trim() || undefined, model = p.model.trim();
  switch (p.provider) {
    case "openai": return (await import("@ai-sdk/openai")).createOpenAI({ apiKey, baseURL })(model);
    case "anthropic":
      // Anthropic asks browser callers to state that they know the key is exposed to the page.
      return (await import("@ai-sdk/anthropic")).createAnthropic({ apiKey, baseURL, headers: { "anthropic-dangerous-direct-browser-access": "true" } })(model);
    case "google": return (await import("@ai-sdk/google")).createGoogle({ apiKey, baseURL })(model);
    case "openrouter":
      // This provider ignores the SDK's `reasoning` option: it takes the effort as a model setting (and has no "max").
      return (await import("@openrouter/ai-sdk-provider")).createOpenRouter({ apiKey })(model, effort === "provider-default" ? {} : { reasoning: { effort: effort === "max" ? "xhigh" : effort } });
    case "openai-compatible": {
      const { createOpenAICompatible } = await import("@ai-sdk/openai-compatible");
      return createOpenAICompatible({ name: p.name.trim() || "custom", baseURL: baseURL ?? "", apiKey })(model);
    }
  }
}

/** A tiny request to check the key, the model name and the connection. Resolves to null when it worked. */
export async function testProfile(p: AiProfile): Promise<import("./types").RunError | null> {
  try {
    const { generateText } = await import("ai");
    await generateText({ model: await createModel(p, "provider-default"), prompt: "Reply with the single word: OK", maxOutputTokens: 16, maxRetries: 0 });
    return null;
  } catch (e) {
    return (await import("./engine")).explainError(e);
  }
}
