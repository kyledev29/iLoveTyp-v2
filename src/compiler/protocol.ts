export type FileData = string | Uint8Array;

export interface Pos { line: number; col: number } // 0-based
export interface Diagnostic {
  severity: "error" | "warning" | string;
  path: string;
  package: string;
  from: Pos;
  to: Pos;
  message: string;
}
export interface MissingPackageInfo {
  spec: string; // @preview/name:1.0.0
  reason: "offline" | "download-failed" | "not-installed";
}

export type Request =
  | { type: "init"; baseUrl: string; fonts: string[] }
  | { type: "reset"; files: Record<string, FileData> }
  | { type: "set-file"; path: string; data: FileData }
  | { type: "remove-file"; path: string }
  | { type: "compile"; main: string; full?: boolean }
  | { type: "pdf"; main: string }
  | { type: "vector"; main: string };

export type Envelope = Request & { id: number };

export interface CompileResponse {
  /** "new" = full document, "diff" = delta against the previous successful compile. */
  mode: "new" | "diff";
  delta?: Uint8Array;
  diagnostics: Diagnostic[];
  hasError: boolean;
  missing: MissingPackageInfo[];
  downloaded: string[];
  ms: number;
  superseded?: boolean;
}

export type Message =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
  | { event: "progress"; value: number };
