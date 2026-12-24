/* Quick verification of the new package-source feature logic (run: npx tsx scripts/test-tree.ts) */
import { buildSourceTree } from "../src/packages/tree.ts";
import { RAW_URL } from "../src/packages/config.ts";

const res = await fetch("https://raw.githubusercontent.com/kyledev29/TypstPackageIndex/refs/heads/main/typst-packages-tree.json");
if (!res.ok) throw new Error(`tree HTTP ${res.status}`);
const raw = await res.json();
const versions = Object.keys(raw.aatts);
console.log("aatts versions:", versions);
const files = raw.aatts[versions.at(-1)!];

const nodes = buildSourceTree(files);
const count = (ns: any[]): number => ns.reduce((n, x) => n + (x.kind === "dir" ? count(x.children) : 1), 0);
console.log("files in index:", files.filter((f: string) => !f.endsWith("/")).length, "| files in tree:", count(nodes));
console.log("root:", nodes.map((n) => `${n.name}${n.kind === "dir" ? "/" : ""}`).join(", "));
const lib = nodes.find((n) => n.name === "lib")!;
console.log("lib children (first 3):", lib.children.slice(0, 3).map((n) => n.name));

// fetch one real file from the registry source
const url = `${RAW_URL}/aatts/${versions.at(-1)}/typst.toml`;
console.log("fetch:", url);
const fr = await fetch(url);
const text = await fr.text();
console.log("HTTP", fr.status, "typst.toml head:", text.split("\n").slice(0, 4).join(" | "));
if (fr.status !== 200 || !text.includes("[package]")) throw new Error("raw fetch failed");
console.log("OK");
