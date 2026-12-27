import type { FileData } from "../compiler/protocol";
import type { HistoryMount } from "./history";

/** What the agent needs from the editor. The Editor page implements it; tests use an in-memory copy. */
export interface Problem { severity: "error" | "warning"; path: string; /** 1-based */ line: number; /** 1-based */ col: number; message: string }
export interface MissingPkg { spec: string; reason: "offline" | "download-failed" | "not-installed" }
export interface CompileReport { problems: Problem[]; missing: MissingPkg[]; ok: boolean }
export interface FileInfo { path: string; size: number; text: boolean }

/** Cursor and selection of the file open in the editor. */
export interface EditorSnapshot { path: string; cursorLine: number; selection: string; selectionLines: [number, number] | null }

/** Lets the editor show a file being written while the model is still producing it. Nothing is committed until the tool runs. */
export interface StreamSink {
  /** The file starts receiving streamed text: open it (create it if new) and remember its text so the tool still sees the original. */
  begin(path: string): Promise<void>;
  /** Show this text as the file's content. */
  update(path: string, text: string): void;
  /** The tool call is over. If it did not commit an edit, the original text comes back. */
  end(path: string): void;
}

export interface AgentWorkspace {
  /** Makes a file the entry of the preview (a template whose entrypoint is not main.typ). */
  setEntry?(path: string): void;
  files(): FileInfo[];
  /** The text of a project file; null when it is missing or binary. */
  readText(path: string): string | null;
  /** Creates or replaces a text file. */
  writeText(path: string, text: string): Promise<void>;
  /** Every folder of the project, empty ones included. */
  dirs(): string[];
  /** A file of any kind (text as a string, anything else as bytes); null when it does not exist. */
  readData(path: string): FileData | null;
  /** Creates or replaces a file of any kind. */
  writeData(path: string, data: FileData): Promise<void>;
  createDir(path: string): Promise<void>;
  /** Deletes a file, or a folder with everything in it. */
  remove(path: string): Promise<void>;
  /** Compiles the project and resolves once the result is known. */
  compile(): Promise<CompileReport>;
  /** The file the preview is compiled from. */
  entry(): string;
  /** The file open in the editor. */
  active(): string;
  /** The open file with its cursor and selection (the chat sends them as context). */
  editor?(): EditorSnapshot | null;
  stream?: StreamSink;
  /** Opens a file in front of the user, jumping to a line of a text file. */
  show?(path: string, line?: number): Promise<void>;
}

export interface PackageHit { /** Picture of the template\'s first page */ thumbnail?: string | null; name: string; version: string; description: string; template: boolean }
export interface AgentServices {
  /** The project's history as a read-only folder (the hidden `.timeline` mount). Absent when there is none. */
  history?: HistoryMount;
  searchPackages(query: string, templatesOnly?: boolean): Promise<PackageHit[]>;
  /** The files a new project from this template starts with. Null when the package is unknown or has no template. */
  templateFiles?(name: string): Promise<TemplateSource | null>;
  packageReadme(name: string, version?: string): Promise<string | null>;
  /** Every file of one package version, paths relative to the package root ("src/lib.typ"). Null when unknown. */
  packageFiles(name: string, version?: string): Promise<string[] | null>;
  /** The text of one file of a package version (latest when version is omitted). Null when the file does not exist. */
  packageFile(name: string, version: string | undefined, path: string): Promise<string | null>;
}

export type FinishStatus = "done" | "gave_up";
export type RunStatus = "running" | "done" | "gave_up" | "limit" | "aborted" | "error";

export type ErrorCode = "not-configured" | "auth" | "not-found" | "rate-limit" | "network" | "bad-request" | "unknown";
export interface RunError { code: ErrorCode; detail: string }

export type AgentEvent =
  | { type: "round"; round: number }
  | { type: "text"; delta: string }
  /** A tool call began (its arguments are still arriving). */
  | { type: "tool-start"; id: string; name: string }
  /** The arguments so far, for tools listed in `streamTools`. */
  | { type: "tool-input"; id: string; name: string; partial: unknown }
  | { type: "tool-call"; id: string; name: string; input: unknown }
  | { type: "tool-result"; id: string; name: string; output: string; failed: boolean };

export interface TemplateSource { version: string; entrypoint: string; files: { path: string; data: Uint8Array }[] }
