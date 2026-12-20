// Writes dist/precache-manifest.json (every built file with a content hash) and dist/sw.js.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SKIP = /(^|\/)(sw\.js|precache-manifest\.json|_headers|_redirects)$|\.(md|map)$/;

function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

export default function offline() {
  let outDir = "";
  return {
    name: "ilovetyp-offline",
    apply: "build",
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle() {
      const files = walk(outDir).filter((rel) => !SKIP.test(rel)).sort().map((rel) => {
        const bytes = fs.readFileSync(path.join(outDir, rel));
        return { url: rel, size: bytes.length, hash: createHash("sha256").update(bytes).digest("hex").slice(0, 12) };
      });
      const version = createHash("sha256").update(files.map((f) => `${f.url}:${f.hash}`).join("|")).digest("hex").slice(0, 10);
      const total = files.reduce((n, f) => n + f.size, 0);
      fs.writeFileSync(path.join(outDir, "precache-manifest.json"), JSON.stringify({ version, total, files }));
      const template = fs.readFileSync(path.resolve(import.meta.dirname, "sw.template.js"), "utf8");
      fs.writeFileSync(path.join(outDir, "sw.js"), template.replace("__VERSION__", version));
      console.log(`offline: ${files.length} files, ${(total / 1048576).toFixed(1)} MiB, version ${version}`);
    },
  };
}
