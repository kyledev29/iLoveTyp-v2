/**
 * Files the user attaches in the chat are kept in the project, in `chat/`, so the agent can read them again in any
 * later turn or conversation. The message then only names them.
 */
import { decodeFile } from "../project/fs";
import type { Prepared } from "./attachments";
import { sameData } from "./tracked";
import type { AgentWorkspace } from "./types";

export const CHAT_DIR = "chat";

export interface SavedFile { file: Prepared; path: string }

const safeName = (name: string) => name.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, "_").replace(/^[.\s]+/, "").trim() || "file";

/** Writes one attachment. The same file sent again is reused; a different one with the same name gets a number. */
async function save(ws: AgentWorkspace, file: Prepared): Promise<string> {
  const dir = ws.readData(CHAT_DIR) === null ? CHAT_DIR : `${CHAT_DIR}-files`; // the user has a file called "chat"
  const name = safeName(file.name), dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 1; ; n++) {
    const path = `${dir}/${n === 1 ? name : `${stem}-${n}${ext}`}`;
    const data = decodeFile(path, file.bytes), old = ws.readData(path);
    if (old === null) await ws.writeData(path, data);
    else if (!sameData(old, data)) continue;
    return path;
  }
}

/** A file that cannot be written (storage full) is returned in `unsaved`, so that nothing is silently lost. */
export async function saveChatFiles(ws: AgentWorkspace, files: Prepared[]): Promise<{ saved: SavedFile[]; unsaved: Prepared[] }> {
  const saved: SavedFile[] = [], unsaved: Prepared[] = [];
  for (const file of files) {
    try { saved.push({ file, path: await save(ws, file) }); }
    catch { unsaved.push(file); }
  }
  return { saved, unsaved };
}
