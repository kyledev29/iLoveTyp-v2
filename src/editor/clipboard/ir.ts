/**
 * Intermediate representation of pasted rich text. The HTML on the clipboard is read once into these blocks, and a
 * renderer per target language (Typst, Markdown) turns them into markup.
 */
export type Mark = "bold" | "italic" | "underline" | "strike" | "sup" | "sub" | "mark";
export type Align = "left" | "center" | "right";

export type Inline =
  | { t: "text"; v: string }
  | { t: "br" }
  | { t: "code"; v: string }
  | { t: "mark"; k: Mark; c: Inline[] }
  | { t: "link"; href: string; c: Inline[] }   // href is always an absolute http(s), mailto, tel or ftp URL
  | { t: "img"; src: string; alt: string; file?: string };  // file: the path it was saved to in the project, relative to the document

export interface Cell {
  c: Block[];
  x: number; y: number;                // position in the grid, spans included
  colspan: number; rowspan: number;
  align?: Align;                       // only where it differs from the column's alignment
}
export interface TableRow { cells: Cell[]; pad: number }   // pad: empty cells the row lacks to be as wide as the table
export interface Table { t: "table"; rows: TableRow[]; cols: number; header: number; align: (Align | undefined)[] }
export interface List { t: "list"; ordered: boolean; start: number; items: Block[][] }

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: number; c: Inline[] }
  | List
  | { t: "quote"; c: Block[] }
  | { t: "pre"; v: string; lang: string }
  | { t: "hr" }
  | Table;

export const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/** The text of inline nodes, without any markup. */
export function plainText(c: Inline[]): string {
  let s = "";
  for (const n of c) {
    if (n.t === "text" || n.t === "code") s += n.v;
    else if (n.t === "br") s += " ";
    else if (n.t === "img") s += n.alt;
    else s += plainText(n.c);
  }
  return s;
}

/** Does the content hold anything beyond plain paragraphs of text? Only then is a paste worth converting. */
export function isRich(blocks: Block[]): boolean {
  return blocks.some((b) => b.t !== "p" || b.c.some((n) => n.t !== "text" && n.t !== "br"));
}

/** Every image address in the content (each once). */
export function imageSources(blocks: Block[]): string[] {
  const found = new Set<string>();
  visit(blocks, (n) => { if (n.t === "img") found.add(n.src); });
  return [...found];
}

/** Records, for every image whose address is in `files`, where it was saved. */
export function attachImages(blocks: Block[], files: ReadonlyMap<string, string>): void {
  visit(blocks, (n) => { if (n.t === "img") { const f = files.get(n.src); if (f) n.file = f; } });
}

function visit(blocks: Block[], fn: (n: Inline) => void): void {
  const inline = (c: Inline[]) => { for (const n of c) { fn(n); if (n.t === "mark" || n.t === "link") inline(n.c); } };
  for (const b of blocks) {
    if (b.t === "p" || b.t === "h") inline(b.c);
    else if (b.t === "quote") visit(b.c, fn);
    else if (b.t === "list") for (const it of b.items) visit(it, fn);
    else if (b.t === "table") for (const r of b.rows) for (const c of r.cells) visit(c.c, fn);
  }
}

/** Removes the given marks, keeping their content (inside `*…*`, a pasted bold word must not carry `*` of its own). */
export function stripMarks(blocks: Block[], kinds: readonly Mark[]): void {
  if (!kinds.length) return;
  const un = (c: Inline[]): Inline[] => c.flatMap((n): Inline[] =>
    n.t === "mark" ? (kinds.includes(n.k) ? un(n.c) : [{ ...n, c: un(n.c) }]) : n.t === "link" ? [{ ...n, c: un(n.c) }] : [n]);
  for (const b of blocks) {
    if (b.t === "p" || b.t === "h") b.c = un(b.c);
    else if (b.t === "quote") stripMarks(b.c, kinds);
    else if (b.t === "list") for (const it of b.items) stripMarks(it, kinds);
    else if (b.t === "table") for (const r of b.rows) for (const c of r.cells) stripMarks(c.c, kinds);
  }
}
