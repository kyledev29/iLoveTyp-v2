/** What the agent needs from the editor. The Editor page implements it; tests use an in-memory copy. */
export interface Problem { severity: "error" | "warning"; path: string; /** 1-based */ line: number; /** 1-based */ col: number; message: string }
export interface MissingPkg { spec: string; reason: "offline" | "download-failed" | "not-installed" }
export interface CompileReport { problems: Problem[]; missing: MissingPkg[]; ok: boolean }
export interface FileInfo { path: string; size: number; text: boolean }

export interface AgentWorkspace {
  files(): FileInfo[];
  /** The text of a project file; null when it is missing or binary. */
  readText(path: string): string | null;
  /** Creates or replaces a text file. */
  writeText(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Compiles the project and resolves once the result is known. */
  compile(): Promise<CompileReport>;
  /** The file the preview is compiled from. */
  entry(): string;
  /** The file open in the editor. */
  active(): string;
}

export interface PackageHit { name: string; version: string; description: string; template: boolean }
export interface AgentServices {
  searchPackages(query: string): Promise<PackageHit[]>;
  packageReadme(name: string, version?: string): Promise<string | null>;
}

export type FinishStatus = "done" | "gave_up";
export type RunStatus = "running" | "done" | "gave_up" | "limit" | "aborted" | "error";

export type ErrorCode = "not-configured" | "auth" | "not-found" | "rate-limit" | "network" | "bad-request" | "unknown";
export interface RunError { code: ErrorCode; detail: string }

export type AgentEvent =
  | { type: "round"; round: number }
  | { type: "text"; delta: string }
  | { type: "tool-call"; id: string; name: string; input: unknown }
  | { type: "tool-result"; id: string; name: string; output: string; failed: boolean };
