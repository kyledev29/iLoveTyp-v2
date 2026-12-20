import type { FixRequest } from "./fixRunner";

/** The AI SDK and the skills are loaded the first time a run starts, not with the editor. */
export const startFix = async (req: FixRequest) => (await import("./fixRunner")).startFix(req);
export type { FixRequest };
