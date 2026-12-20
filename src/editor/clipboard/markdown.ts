import { isWord, plainText, type Block, type Inline, type List, type Table } from "./ir";

/*
 * Blocks → GitHub-flavoured Markdown. Text is escaped so that it stays text; marks that Markdown has no syntax for
 * (underline, sup, sub, highlight) use the HTML tags, which the preview accepts. Tables become GFM pipe tables: a cell
 * is one line (paragraphs are joined with <br>), and spans are expanded into empty cells, since GFM has none.
 */

export interface InlineCtx {
  oneLine: boolean;      // inside a table cell or a heading: a line break becomes <br> / a space
  table: boolean;        // inside a table cell: `|` must be escaped
  lineStart: boolean;
  prev: string;
  next: string;
}

function escText(s: string, lineStart: boolean, prev: string, next: string, table: boolean): string {
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  let lead = -1;
  if (lineStart) {
    if (/^(#{1,6}|>|[-+*]|\d+[.)])(?=\s|$)/.test(s) || /^[-=_*]{3,}\s*$/.test(s)) lead = /^\d+[.)]/.test(s) ? /^\d+/.exec(s)![0].length : 0;
    else if (/^>/.test(s)) lead = 0;
  }
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i], p = i ? s[i - 1] : prev, n = i + 1 < s.length ? s[i + 1] : next;
    if (i === lead) { out += "\\" + c; continue; }
    switch (c) {
      case "\\": case "`": case "*": case "[": case "]": case "<": out += "\\" + c; break;
      case "_": out += isWord(p) && isWord(n) ? c : "\\_"; break;
      case "~": out += p === "~" || n === "~" ? "\\~" : c; break;
      case "|": out += table ? "\\|" : c; break;
      case "&": out += /^[#\w]+;/.test(s.slice(i + 1, i + 12)) ? "\\&" : c; break;
      default: out += c;
    }
  }
  return out;
}

/** A URL inside a Markdown link destination: parentheses and spaces would end it early. */
const dest = (u: string) => u.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/</g, "%3C").replace(/>/g, "%3E");

function rawInline(v: string, table: boolean): string {
  v = v.replace(/\r?\n/g, " ");
  if (table) v = v.replace(/\|/g, "\\|");
  if (!v.trim()) return v;
  const run = Math.max(0, ...(v.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(run + 1);
  return fence + (run || /^`|`$/.test(v) ? ` ${v} ` : v) + fence;
}

const isPunct = (c: string | undefined) => !!c && !/[\p{L}\p{N}\s]/u.test(c);

function splitUrls(s: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = [];
  let last = 0;
  for (const m of s.matchAll(/https?:\/\/[^\s<>"\[\]{}|\\^`]+/g)) {
    let url = m[0].replace(/[.,;:!?'"]+$/, "");
    while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1);
    if (url.length <= "https://".length) continue;
    if (m.index! > last) out.push({ text: s.slice(last, m.index) });
    out.push({ text: url, url });
    last = m.index! + url.length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

export function inlineMd(nodes: Inline[], ctx: InlineCtx): string {
  let out = "";
  let ls = ctx.lineStart;
  nodes.forEach((n, i) => {
    const prevCh = out ? out[out.length - 1] : ctx.prev;
    const nx = nodes[i + 1];
    const nextCh = nx ? (nx.t === "text" ? nx.v[0] ?? "" : "") : ctx.next;
    switch (n.t) {
      case "text": {
        let pos = 0;
        for (const part of splitUrls(n.v)) {
          out += part.url ? part.url : escText(part.text, ls && pos === 0, pos ? n.v[pos - 1] : prevCh, n.v[pos + part.text.length] ?? nextCh, ctx.table);
          pos += part.text.length;
        }
        ls = false;
        break;
      }
      case "br": if (ctx.oneLine) out += "<br>"; else { out += "\\\n"; ls = true; } break;
      case "code": out += rawInline(n.v, ctx.table); ls = false; break;
      case "img":
        out += n.file || /^https?:/i.test(n.src) ? `![${escText(n.alt, false, "", "", ctx.table)}](${dest(n.file ?? n.src)})` : escText(n.alt, ls, prevCh, nextCh, ctx.table);
        ls = false;
        break;
      case "mark":
      case "link": {
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inlineMd(n.c, { ...ctx, lineStart: false, prev: "*", next: "*" }))!;
        const [, lead, core, trail] = m;
        if (!core) { out += lead + trail; break; }
        out += lead;
        if (n.t === "link") {
          const label = plainText(n.c).trim();
          out += label === n.href && !/[\s()<>]/.test(n.href) && /^https?:/i.test(n.href) ? `<${n.href}>` : `[${core}](${dest(n.href)})`;
        } else {
          const before = lead ? " " : prevCh, after = trail ? " " : nextCh;
          // Emphasis next to a word needs the text at its edge to be a letter or digit; otherwise use the HTML tag.
          const edgeOk = !(isWord(before) && isPunct(core[0])) && !(isWord(after) && isPunct(core[core.length - 1]));
          switch (n.k) {
            case "bold": out += edgeOk ? `**${core}**` : `<strong>${core}</strong>`; break;
            case "italic": out += edgeOk ? `*${core}*` : `<em>${core}</em>`; break;
            case "strike": out += edgeOk ? `~~${core}~~` : `<s>${core}</s>`; break;
            case "underline": out += `<u>${core}</u>`; break;
            case "sup": out += `<sup>${core}</sup>`; break;
            case "sub": out += `<sub>${core}</sub>`; break;
            case "mark": out += `<mark>${core}</mark>`; break;
          }
        }
        out += trail;
        ls = false;
        break;
      }
    }
  });
  return out;
}

// ───────────────────────────── blocks

const indent = (s: string, first: string, rest: string) => s.split("\n").map((l, i) => (i === 0 ? first + l : l ? rest + l : l)).join("\n");

function listMd(l: List): string {
  return l.items.map((item, i) => {
    const marker = l.ordered ? `${l.start + i}.` : "-";
    const body = item.map((b, i) => (i ? (b.t === "list" ? "\n" : "\n\n") : "") + blockMd(b)).join("");
    return indent(body, marker + " ", " ".repeat(marker.length + 1));
  }).join("\n");
}

/** A table cell is a single line. */
function cellText(c: Block[]): string {
  const ctx: InlineCtx = { oneLine: true, table: true, lineStart: false, prev: "", next: "" };
  const part = (b: Block): string => {
    switch (b.t) {
      case "p": return inlineMd(b.c, { ...ctx, lineStart: true });
      case "h": return inlineMd([{ t: "mark", k: "bold", c: b.c }], ctx);
      case "list": return b.items.map((it) => "• " + it.map(part).join("<br>")).join("<br>");
      case "quote": return b.c.map(part).join("<br>");
      case "pre": return rawInline(b.v.replace(/\n+/g, " "), true);
      case "table": return b.rows.map((r) => r.cells.map((c) => c.c.map(part).join("<br>")).join(" | ")).join("<br>");
      case "hr": return "";
    }
  };
  return c.map(part).filter(Boolean).join("<br>");
}

function tableMd(t: Table): string {
  const grid: string[][] = t.rows.map(() => Array<string>(t.cols).fill(""));
  for (const r of t.rows) for (const c of r.cells) grid[c.y][c.x] = cellText(c.c);
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  // GFM needs exactly one header row: the table's own, or else its first row.
  const sep = t.align.map((a) => (a === "left" ? ":---" : a === "right" ? "---:" : a === "center" ? ":---:" : "---"));
  return [row(grid[0]), row(sep), ...grid.slice(1).map(row)].join("\n");
}

export function blockMd(b: Block): string {
  switch (b.t) {
    case "p": return inlineMd(b.c, { oneLine: false, table: false, lineStart: true, prev: "", next: "" });
    case "h": return "#".repeat(b.level) + " " + inlineMd(b.c, { oneLine: true, table: false, lineStart: false, prev: "", next: "" });
    case "list": return listMd(b);
    case "quote": return blocksMd(b.c).split("\n").map((l) => (l ? "> " + l : ">")).join("\n");
    case "pre": {
      const run = Math.max(0, ...(b.v.match(/`{3,}/g) ?? []).map((r) => r.length));
      const fence = "`".repeat(Math.max(3, run + 1));
      return `${fence}${b.lang.replace(/[^\w#+.-]/g, "")}\n${b.v}\n${fence}`;
    }
    case "hr": return "---";
    case "table": return tableMd(b);
  }
}

export const blocksMd = (blocks: Block[]): string => blocks.map(blockMd).join("\n\n");
