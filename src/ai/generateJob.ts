/**
 * The hand-over from the Generate dialog to the chat sidebar of the new project. It is stored, so a reload between
 * the two does not lose it, and it is taken only once.
 */
import type { Prepared } from "./attachments";
import { putRecord, takeRecord } from "./chatDb";

export interface GenerateJob { mode: "plan" | "direct"; text: string; files: Prepared[] }

const key = (projectId: string) => `generate:${projectId}`;
export const saveGenerateJob = (projectId: string, job: GenerateJob) => putRecord({ ...job, projectId: key(projectId) });
export const takeGenerateJob = (projectId: string) => takeRecord<GenerateJob>(key(projectId));
