import type { CompileResponse, Envelope, FileData, Message, Request } from "./protocol";
import { BUNDLED_FONTS } from "./fonts";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };
type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;

/** One engine for the whole app: starting it loads ~27 MB of wasm, so never do it twice. */
let shared: { client: CompilerClient; ready: Promise<void> } | null = null;
export function getCompiler() {
  if (!shared) {
    const client = new CompilerClient();
    const ready = client.init().then(() => undefined).catch((e) => { client.dispose(); shared = null; throw e; });
    shared = { client, ready };
  }
  return shared;
}

/** Main-thread handle to the compiler worker. */
export class CompilerClient {
  private worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private pending = new Map<number, Pending>();
  private seq = 0;
  onProgress?: (value: number) => void;

  constructor() {
    this.worker.onmessage = (e: MessageEvent<Message>) => {
      const m = e.data;
      if ("event" in m) return this.onProgress?.(m.value);
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      m.ok ? p.resolve(m.value) : p.reject(new Error(m.error));
    };
    this.worker.onerror = (e) => {
      console.error("Compiler worker error:", e.message || e);
      const err = new Error(e.message || "Compiler worker crashed");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  private call<T>(req: DistributiveOmit<Envelope, "id">): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...req, id });
    });
  }

  init() {
    const baseUrl = new URL(import.meta.env.BASE_URL, location.href).href;
    return this.call<null>({ type: "init", baseUrl, fonts: BUNDLED_FONTS });
  }
  reset(files: Record<string, FileData>) { return this.call<null>({ type: "reset", files }); }
  setFile(path: string, data: FileData) { return this.call<null>({ type: "set-file", path, data }); }
  removeFile(path: string) { return this.call<null>({ type: "remove-file", path }); }
  compile(main: string, full = false) { return this.call<CompileResponse>({ type: "compile", main, full }); }
  pdf(main: string) { return this.call<Uint8Array>({ type: "pdf", main }); }
  vector(main: string) { return this.call<Uint8Array>({ type: "vector", main }); }

  dispose() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("Compiler disposed"));
    this.pending.clear();
  }
}

export type { Request };
