/// <reference lib="webworker" />
import { CompileFormatEnum, createTypstCompiler, type IncrementalServer, type TypstCompiler } from "@myriaddreamin/typst.ts/compiler";
import { loadFonts, withAccessModel, withPackageRegistry } from "@myriaddreamin/typst.ts/options.init";
import { ensurePackages, OfflineRegistry } from "../packages/preflight";
import { specKey } from "../packages/store";
import type { CompileResponse, Diagnostic, Envelope, FileData, Message, Request } from "./protocol";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const send = (m: Message, transfer: Transferable[] = []) => ctx.postMessage(m, transfer);

const compiler: TypstCompiler = createTypstCompiler();
const registry = new OfflineRegistry();
const sources = new Map<string, string>(); // .typ files, for package pre-flight
const enc = new TextEncoder();

let needFull = true; // the next incremental compile must send the whole document

// ---- job queue: everything after init runs strictly in order -------------------------
type Job = Envelope;
const queue: Job[] = [];
let wake: (() => void) | null = null;
const push = (j: Job) => { queue.push(j); wake?.(); };

async function fetchBytes(url: URL, label: string): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    throw new Error(`Typst engine asset unreachable: ${label} at ${url.href} (${reason})`);
  }
  if (!res.ok) throw new Error(`Typst engine asset unavailable: ${label} (HTTP ${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!bytes.length) throw new Error(`Typst engine asset is empty: ${label}`);
  return bytes;
}

async function loadWasm(baseUrl: string): Promise<Uint8Array> {
  const dir = new URL("wasm/compiler/", baseUrl);
  const manifestBytes = await fetchBytes(new URL("manifest.json", dir), "compiler/manifest.json");
  let manifest: { size: number; parts: string[] };
  try { manifest = JSON.parse(new TextDecoder().decode(manifestBytes)); }
  catch { throw new Error("Typst engine compiler manifest is invalid"); }
  if (!Number.isSafeInteger(manifest.size) || manifest.size <= 0 || !Array.isArray(manifest.parts) || !manifest.parts.length) {
    throw new Error("Typst engine compiler manifest is incomplete");
  }

  const out = new Uint8Array(manifest.size);
  let offset = 0;
  for (const [i, name] of manifest.parts.entries()) {
    const buf = await fetchBytes(new URL(name, dir), `compiler/${name}`);
    if (offset + buf.length > out.length) throw new Error(`Typst engine compiler part is oversized: ${name}`);
    out.set(buf, offset);
    offset += buf.length;
    send({ event: "progress", value: (i + 1) / manifest.parts.length });
  }
  if (offset !== manifest.size) {
    throw new Error(`Typst engine compiler is incomplete (${offset}/${manifest.size} bytes)`);
  }
  return out;
}

async function init(req: Extract<Request, { type: "init" }>) {
  const [wasm, fonts] = await Promise.all([
    loadWasm(req.baseUrl),
    Promise.all(req.fonts.map((f) => fetchBytes(new URL(`fonts/${f}`, req.baseUrl), `fonts/${f}`))),
  ]);
  await compiler.init({
    getModule: () => wasm,
    beforeBuild: [loadFonts(fonts, { assets: false }), withAccessModel(registry.am), withPackageRegistry(registry)],
  });
}

const isTypst = (p: string) => p.endsWith(".typ");
const abs = (p: string) => (p.startsWith("/") ? p : `/${p}`);

function putFile(path: string, data: FileData) {
  const p = abs(path);
  if (typeof data === "string") {
    if (isTypst(p)) { compiler.addSource(p, data); sources.set(p, data); }
    else compiler.mapShadow(p, enc.encode(data));
  } else {
    compiler.mapShadow(p, data);
    sources.delete(p);
  }
}

function parseRange(r: string): { from: { line: number; col: number }; to: { line: number; col: number } } {
  const m = /^(\d+):(\d+)(?:-(\d+):(\d+))?$/.exec(r);
  if (!m) return { from: { line: 0, col: 0 }, to: { line: 0, col: 0 } };
  const from = { line: +m[1], col: +m[2] };
  return { from, to: m[3] ? { line: +m[3], col: +m[4] } : from };
}

function toDiagnostics(raw: unknown[] | undefined): Diagnostic[] {
  return (raw ?? []).map((d) => {
    const x = d as { package: string; path: string; severity: string; range: string; message: string };
    return { severity: x.severity, path: x.path, package: x.package, message: x.message, ...parseRange(x.range) };
  });
}

async function compile(main: string, server: IncrementalServer, full = false): Promise<CompileResponse> {
  if (full) needFull = true;
  const t0 = performance.now();
  const pre = await ensurePackages([...sources.values()], registry);

  if (needFull) server.reset();
  const mode = needFull ? "new" : "diff";
  const r = await compiler.compile({ mainFilePath: abs(main), incrementalServer: server, diagnostics: "full" });
  const delta = r.result;
  if (delta) needFull = false;

  return {
    mode,
    delta,
    diagnostics: toDiagnostics(r.diagnostics),
    hasError: !delta,
    missing: pre.missing.map((m) => ({ spec: specKey(m.spec), reason: m.reason })),
    downloaded: pre.downloaded.map(specKey),
    ms: Math.round(performance.now() - t0),
  };
}

async function handle(job: Job, server: IncrementalServer): Promise<unknown> {
  switch (job.type) {
    case "reset":
      compiler.resetShadow();
      sources.clear();
      for (const [p, d] of Object.entries(job.files)) putFile(p, d);
      needFull = true;
      return null;
    case "set-file":
      putFile(job.path, job.data);
      return null;
    case "remove-file":
      compiler.unmapShadow(abs(job.path));
      sources.delete(abs(job.path));
      return null;
    case "compile":
      return compile(job.main, server, job.full);
    case "pdf":
    case "vector": {
      await ensurePackages([...sources.values()], registry);
      const format = job.type === "pdf" ? CompileFormatEnum.pdf : CompileFormatEnum.vector;
      const r = await compiler.compile({ mainFilePath: abs(job.main), format, diagnostics: "full" });
      if (!r.result) throw new Error(toDiagnostics(r.diagnostics).find((d) => d.severity === "error")?.message ?? "Compilation failed");
      return r.result;
    }
    default:
      throw new Error(`Unknown request: ${(job as { type: string }).type}`);
  }
}

async function run(server: IncrementalServer): Promise<never> {
  for (;;) {
    while (!queue.length) await new Promise<void>((r) => (wake = r));
    wake = null;
    const job = queue.shift()!;

    // A newer compile makes any queued older compile pointless.
    if (job.type === "compile" && queue.some((q) => q.type === "compile")) {
      send({ id: job.id, ok: true, value: { superseded: true, mode: "diff", diagnostics: [], hasError: false, missing: [], downloaded: [], ms: 0 } satisfies CompileResponse });
      continue;
    }
    try {
      const value = await handle(job, server);
      const transfer = value instanceof Uint8Array ? [value.buffer] : (value as CompileResponse | null)?.delta ? [(value as CompileResponse).delta!.buffer] : [];
      send({ id: job.id, ok: true, value }, transfer as Transferable[]);
    } catch (e) {
      send({ id: job.id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
}

ctx.onmessage = async (e: MessageEvent<Envelope>) => {
  const req = e.data;
  if (req.type !== "init") return push(req);
  try {
    await init(req);
    send({ id: req.id, ok: true, value: null });
    // The incremental server lives as long as this callback; it never returns.
    void compiler.withIncrementalServer((server) => run(server));
  } catch (err) {
    send({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
