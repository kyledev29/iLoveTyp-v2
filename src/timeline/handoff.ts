/**
 * The two moments where work changes hands between the user and the AI. The AI code calls these without knowing
 * about the timeline; the editor registers what they do while a project is open.
 */
export interface HandoffInfo {
  /** One line about what the AI did. */
  summary: string;
  /** How the run ended: "done", "gave_up", "limit", "aborted", "error". */
  status: string;
}
export interface HandoffHandler {
  /** The user's edits are about to be handed to the AI. */
  before(): Promise<void>;
  /** The AI stopped (for any reason): its work is handed back. */
  after(info: HandoffInfo): Promise<void>;
}

let handler: HandoffHandler | null = null;
export const setHandoffHandler = (h: HandoffHandler | null) => { handler = h; };
export const handoffBefore = async () => { try { await handler?.before(); } catch { /* history must never stop the AI */ } };
export const handoffAfter = async (info: HandoffInfo) => { try { await handler?.after(info); } catch { /* history must never stop the AI */ } };
