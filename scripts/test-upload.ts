/** Tests for folder upload (reading a dropped folder, planning the import).   Run: npm run test:upload */
import { MAX_FILES, hasDirectory, pickedFromInput, planImport, readDrop } from "../src/lib/folderImport.ts";

let failed = 0;
const fail = (m: string) => { failed++; console.log("  ✗ " + m); };
const eq = (name: string, got: unknown, want: unknown) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) fail(`${name}\n      got  ${a}\n      want ${b}`); else console.log("  ✓ " + name);
};

// ── a fake of the browser's FileSystemEntry API: readEntries hands out at most `batch` entries per call, like the real one
type Node = { name: string; kids?: Node[]; size?: number };
const file = (name: string, size = 1): Node => ({ name, size });
const dir = (name: string, ...kids: Node[]): Node => ({ name, kids });
function entry(n: Node, batch = 100): any {
  if (n.kids) {
    return {
      isDirectory: true, isFile: false, name: n.name,
      createReader() {
        let i = 0;
        return { readEntries: (ok: (e: any[]) => void) => { const part = n.kids!.slice(i, i + batch); i += batch; setTimeout(() => ok(part.map((k) => entry(k, batch))), 0); } };
      },
    };
  }
  return { isDirectory: false, isFile: true, name: n.name, file: (ok: (f: File) => void) => ok(new File([new Uint8Array(n.size ?? 1)], n.name)) };
}
const drop = (nodes: Node[], batch = 100) => ({
  items: nodes.map((n) => ({ kind: "file", webkitGetAsEntry: () => entry(n, batch), getAsFile: () => (n.kids ? null : new File(["x"], n.name)) })),
  files: [] as File[],
}) as unknown as DataTransfer;

console.log("■ reading a dropped folder");
{
  const picked = await readDrop(drop([
    dir("Report", file("main.typ"), dir("figures", file("a.png"), file("b.png"), file("c.png")), dir("empty"), file(".DS_Store"), dir("__MACOSX", file("x")), file("._main.typ")),
    file("note.txt"),
  ], 2));
  eq("files (junk left out, batches of 2 read to the end)", picked.files.map((f) => f.path).sort(), ["Report/figures/a.png", "Report/figures/b.png", "Report/figures/c.png", "Report/main.typ", "note.txt"]);
  eq("folders, the empty one included", picked.dirs, ["Report", "Report/empty", "Report/figures"]);
  eq("not flagged as too big", picked.tooMany, false);
}
{
  const many = dir("Big", ...Array.from({ length: 250 }, (_, i) => file(`f${i}.txt`)));
  const picked = await readDrop(drop([many], 100));
  eq("250 files in one folder (three batches of 100)", picked.files.length, 250);
}
{
  const picked = await readDrop(drop([dir("Huge", ...Array.from({ length: MAX_FILES + 5 }, (_, i) => file(`f${i}`)))], 1000));
  eq("more than the limit: refused as a whole", [picked.tooMany, picked.files.length, picked.dirs.length], [true, 0, 0]);
}
{
  const dt = { items: [{ kind: "file", webkitGetAsEntry: () => null, getAsFile: () => null }], files: [new File(["a"], "a.txt"), new File(["b"], "b.txt")] } as unknown as DataTransfer;
  const picked = await readDrop(dt);
  eq("a browser without the entry API: plain files", picked.files.map((f) => f.path), ["a.txt", "b.txt"]);
}
eq("hasDirectory: folder / only files", [hasDirectory(drop([dir("D")])), hasDirectory(drop([file("a")]))], [true, false]);

console.log("\n■ a folder picked with the file dialog");
{
  const f = (rel: string) => Object.defineProperty(new File(["x"], rel.split("/").pop()!), "webkitRelativePath", { value: rel });
  const picked = pickedFromInput([f("Proj/a.typ"), f("Proj/sub/deep/b.png"), f("Proj/.DS_Store"), f("Proj/Thumbs.db")]);
  eq("paths come from webkitRelativePath, junk is dropped", picked.files.map((x) => x.path), ["Proj/a.typ", "Proj/sub/deep/b.png"]);
  eq("parent folders are derived", picked.dirs, ["Proj", "Proj/sub", "Proj/sub/deep"]);
  eq("plain files (no relative path) keep their names", pickedFromInput([new File(["x"], "n.txt")]).files.map((x) => x.path), ["n.txt"]);
}

console.log("\n■ where it goes in the project");
{
  const picked = await readDrop(drop([dir("Report", file("a.typ"), dir("figs", file("x.png"))), dir("Data", file("d.csv")), file("note.txt")]));
  const used = new Set(["Report", "Report (2)", "Report/a.typ", "docs", "note.txt"]);
  const root = planImport(picked, "", new Set(used));
  eq("a folder that exists is not merged or overwritten: next free name", [...root.folders].sort(), ["Data", "Report (3)"]);
  eq("files follow their folder", root.files.map((x) => x.dest).sort(), ["Data/d.csv", "Report (3)/a.typ", "Report (3)/figs/x.png", "note.txt"]);
  eq("folders to create", root.dirs.sort(), ["Data", "Report (3)", "Report (3)/figs"]);
  const into = planImport(picked, "docs", new Set([...used, "docs/Data"]));
  eq("into a subfolder, with a clash there only", [[...into.folders].sort(), into.files.map((x) => x.dest).sort()], [["Data (2)", "Report"], ["docs/Data (2)/d.csv", "docs/Report/a.typ", "docs/Report/figs/x.png", "docs/note.txt"]]);
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall good");
process.exit(failed ? 1 : 0);
