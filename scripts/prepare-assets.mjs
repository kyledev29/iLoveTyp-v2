// Copies typst.ts wasm into public/wasm. The compiler wasm (~27 MiB) exceeds the
// 25 MiB per-file limit of Cloudflare Pages, so it is split into parts that the
// app downloads and joins at runtime.
import fs from "node:fs";
import path from "node:path";

const PART = 8 * 1024 * 1024;
const root = path.resolve(import.meta.dirname, "..");
const pkg = (n) => path.join(root, "node_modules/@myriaddreamin", n, "pkg");
const out = path.join(root, "public/wasm");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "compiler"), { recursive: true });

const compiler = fs.readFileSync(path.join(pkg("typst-ts-web-compiler"), "typst_ts_web_compiler_bg.wasm"));
const parts = [];
for (let i = 0, n = 0; i < compiler.length; i += PART, n++) {
  const name = `part-${String(n).padStart(2, "0")}.bin`;
  fs.writeFileSync(path.join(out, "compiler", name), compiler.subarray(i, i + PART));
  parts.push(name);
}
fs.writeFileSync(path.join(out, "compiler/manifest.json"), JSON.stringify({ size: compiler.length, parts }));
fs.copyFileSync(path.join(pkg("typst-ts-renderer"), "typst_ts_renderer_bg.wasm"), path.join(out, "renderer.wasm"));
console.log(`wasm: compiler split into ${parts.length} parts, renderer copied`);
