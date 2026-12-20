import { isWord, plainText, type Block, type Cell, type Inline, type List, type Table } from "./ir";

/*
 * Blocks → Typst markup. Every piece of text is escaped so that it stays text (`#`, `$`, `@`, `*`, `_` … and the things
 * that only mean something at the start of a line: `= `, `- `, `+ `, `1. `, `/ `). Typst has its own traps too:
 *  - `*` and `_` are only delimiters outside a word, so `snake_case` is safe but `x_` is not;
 *  - after a call such as `#strong[x]`, a following `(`, `[` or `.name` would continue the call, so it is escaped.
 */

export interface InlineCtx {
  oneLine: boolean;      // no line breaks in the output (headings, table cells): a <br> becomes ` \ `
  lineStart: boolean;    // the text begins a line, where `- ` and `= ` would start a list or a heading
  prev: string;          // the character before / after the text in the document, to avoid gluing delimiters to words
  next: string;
}

function escText(s: string, lineStart: boolean, prev: string, next: string): string {
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  let lead = -1;
  if (lineStart) {
    if (/^(=+|[-+/])(?=\s|$)/.test(s)) lead = 0;
    else { const m = /^\d+(\.)(?=\s|$)/.exec(s); if (m) lead = m[0].length - 1; }
  }
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i], p = i ? s[i - 1] : prev, n = i + 1 < s.length ? s[i + 1] : next;
    if (i === lead) { out += "\\" + c; continue; }
    switch (c) {
      case "\\": case "#": case "$": case "@": case "<": case "[": case "]": case "~": case "`": out += "\\" + c; break;
      case "*": case "_": out += isWord(p) && isWord(n) ? c : "\\" + c; break;
      case "-": out += p === "-" || n === "-" || n === "?" ? "\\-" : "-"; break; // `--`, `---` and `-?` are typographic shortcuts
      case "/": out += (n === "/" && p !== ":") || n === "*" ? "\\/" : "/"; break;  // `//` and `/*` start comments
      default: out += c;
    }
  }
  return out;
}

const str = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n")}"`;

/** `https://a.b/c_d` typed in text: a link, since escaping its characters would break it. */
function splitUrls(s: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = [];
  let last = 0;
  for (const m of s.matchAll(/https?:\/\/[^\s<>"\[\]{}|\\^`]+/g)) {
    let url = m[0];
    url = url.replace(/[.,;:!?'"]+$/, "");
    while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1);
    if (url.length <= "https://".length) continue;
    if (m.index! > last) out.push({ text: s.slice(last, m.index) });
    out.push({ text: url, url });
    last = m.index! + url.length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

function rawInline(v: string): string {
  v = v.replace(/\r?\n/g, " ");
  if (!v.trim()) return v;
  const run = Math.max(0, ...(v.match(/`+/g) ?? []).map((r) => r.length));
  if (!run) return "`" + v + "`";
  const fence = "`".repeat(Math.max(3, run + 1));
  return `${fence} ${v} ${fence}`;
}

/** Inline nodes → one string. */
export function inlineTyp(nodes: Inline[], ctx: InlineCtx): string {
  let out = "";
  let afterCall = false;
  let ls = ctx.lineStart;
  const push = (s: string, call = false) => {
    if (!s) return;
    if (afterCall && /^[(.]/.test(s)) s = "\\" + s;
    out += s;
    afterCall = call;
  };

  nodes.forEach((n, i) => {
    const prevCh = out ? out[out.length - 1] : ctx.prev;
    const nx = nodes[i + 1];
    const nextCh = nx ? (nx.t === "text" ? nx.v[0] ?? "" : "") : ctx.next;

    switch (n.t) {
      case "text": {
        const parts = splitUrls(n.v);
        let pos = 0;
        for (const part of parts) {
          if (part.url) push(`#link(${str(part.url)})`, true);
          else push(escText(part.text, ls && pos === 0, pos ? n.v[pos - 1] : prevCh, n.v[pos + part.text.length] ?? nextCh));
          pos += part.text.length;
        }
        ls = false;
        break;
      }
      case "br":
        if (ctx.oneLine) push(" \\ "); else { push("\\\n"); ls = true; }
        break;
      case "code": push(rawInline(n.v)); ls = false; break;
      case "img": {
        if (n.file) push(`#image(${str(n.file)}${n.alt ? `, alt: ${str(n.alt)}` : ""})`, true);
        else if (/^https?:/i.test(n.src)) push(`#link(${str(n.src)})[${escText(n.alt || "image", true, "", "")}]`, true);
        else if (n.alt) push(escText(n.alt, ls, prevCh, nextCh));
        ls = false;
        break;
      }
      case "mark":
      case "link": {
        const inner = (lineStart: boolean, pr: string, ne: string) => inlineTyp(n.c, { ...ctx, lineStart, prev: pr, next: ne });
        const split = (s: string) => { const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!; return { lead: m[1], core: m[2], trail: m[3] }; };
        let s = split(inner(false, "*", "*"));
        if (!s.core) { push(s.lead + s.trail); break; }
        const k = n.t === "mark" ? n.k : null;
        const star = (k === "bold" || k === "italic") && !isWord(s.lead ? " " : prevCh) && !isWord(s.trail ? " " : nextCh);
        push(s.lead);
        if (star) {
          const d = k === "bold" ? "*" : "_";
          push(d + s.core + d);
        } else {
          s = split(inner(true, "[", "]"));
          const body = s.core;
          if (n.t === "link") {
            const label = plainText(n.c).trim(); // a link that just shows its address needs no body
            push(label === n.href || label === n.href.replace(/^(mailto|tel):/, "") ? `#link(${str(n.href)})` : `#link(${str(n.href)})[${body}]`, true);
          }
          else {
            const fn = { bold: "strong", italic: "emph", underline: "underline", strike: "strike", sup: "super", sub: "sub", mark: "highlight" }[n.k];
            push(`#${fn}[${body}]`, true);
          }
        }
        push(s.trail);
        ls = false;
        break;
      }
    }
  });
  return out;
}

// ───────────────────────────── blocks

const indent = (s: string, pad: string) => s.split("\n").map((l) => (l ? pad + l : l)).join("\n");

function listTyp(l: List): string {
  return l.items.map((item, i) => {
    const marker = l.ordered ? (l.start === 1 ? "+" : `${l.start + i}.`) : "-";
    const body = item.map((b, i) => (i ? (b.t === "list" ? "\n" : "\n\n") : "") + blockTyp(b)).join("");
    const [first, ...rest] = body.split("\n");
    return `${marker} ${first}${rest.map((r) => "\n" + (r ? " ".repeat(marker.length + 1) + r : r)).join("")}`;
  }).join("\n");
}

function cellBody(c: Block[]): string {
  if (!c.length) return "";
  if (c.length === 1 && c[0].t === "p") return inlineTyp(c[0].c, { oneLine: true, lineStart: true, prev: "", next: "" });
  return "\n" + indent(blocksTyp(c), "    ") + "\n  ";
}

function cellTyp(cell: Cell): string {
  const args: string[] = [];
  if (cell.colspan > 1) args.push(`colspan: ${cell.colspan}`);
  if (cell.rowspan > 1) args.push(`rowspan: ${cell.rowspan}`);
  if (cell.align) args.push(`align: ${cell.align}`);
  return `${args.length ? `table.cell(${args.join(", ")})` : ""}[${cellBody(cell.c)}]`;
}

function tableTyp(t: Table): string {
  const rowTyp = (r: Table["rows"][number]) => [...r.cells.map(cellTyp), ...Array<string>(r.pad).fill("[]")].join(", ") + ",";
  const lines = [`#table(`, `  columns: ${t.cols},`];
  if (t.align.some(Boolean)) lines.push(`  align: (${t.align.map((a) => a ?? "auto").join(", ")}),`);
  if (t.header) lines.push("  table.header(", ...t.rows.slice(0, t.header).map((r) => "    " + rowTyp(r)), "  ),");
  for (const r of t.rows.slice(t.header)) lines.push("  " + rowTyp(r));
  lines.push(")");
  return lines.join("\n");
}

export function blockTyp(b: Block): string {
  switch (b.t) {
    case "p": return inlineTyp(b.c, { oneLine: false, lineStart: true, prev: "", next: "" });
    case "h": return "=".repeat(b.level) + " " + inlineTyp(b.c, { oneLine: true, lineStart: false, prev: "", next: "" });
    case "list": return listTyp(b);
    case "quote": return `#quote(block: true)[\n${indent(blocksTyp(b.c), "  ")}\n]`;
    case "pre": {
      const run = Math.max(0, ...(b.v.match(/`+/g) ?? []).map((r) => r.length));
      const fence = "`".repeat(Math.max(3, run + 1));
      return `${fence}${b.lang.replace(/[^\w#+.-]/g, "")}\n${b.v}\n${fence}`;
    }
    case "hr": return "#line(length: 100%)";
    case "table": return tableTyp(b);
  }
}

export const blocksTyp = (blocks: Block[]): string => blocks.map(blockTyp).join("\n\n");
