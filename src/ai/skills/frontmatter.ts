/**
 * Reads the YAML front matter of a SKILL.md (the format of Claude Skills):
 *   scalars, folded/literal blocks (`>` and `|`) and one level of nested `key: value` maps (`metadata:`).
 * That is all a skill needs, so no YAML library is used.
 */
export type FrontValue = string | Record<string, string>;
export interface Frontmatter { data: Record<string, FrontValue>; body: string }

const unquote = (s: string) => {
  const v = s.trim();
  return v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) ? v.slice(1, -1) : v;
};
const indentOf = (l: string) => l.length - l.trimStart().length;

export function parseFrontmatter(src: string): Frontmatter {
  const text = src.replace(/\r\n?/g, "\n");
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { data: {}, body: text.trim() };
  const lines = m[1].split("\n");
  const data: Record<string, FrontValue> = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#") || indentOf(line) > 0) continue;
    const kv = /^([A-Za-z0-9_.-]+):[ \t]*(.*)$/.exec(line);
    if (!kv) continue;
    const [, key, rest] = kv;
    const block = /^([>|])[+-]?$/.exec(rest.trim());
    if (block || rest.trim() === "") {
      const inner: string[] = [];
      while (i + 1 < lines.length && (!lines[i + 1].trim() || indentOf(lines[i + 1]) > 0)) inner.push(lines[++i]);
      if (block) {
        const parts = inner.map((l) => l.trim());
        data[key] = (block[1] === ">" ? parts.filter(Boolean).join(" ") : parts.join("\n")).trim();
      } else {
        const map: Record<string, string> = {};
        for (const l of inner) {
          const sub = /^\s+([A-Za-z0-9_.-]+):[ \t]*(.*)$/.exec(l);
          if (sub) map[sub[1]] = unquote(sub[2]);
        }
        data[key] = map;
      }
    } else data[key] = unquote(rest);
  }
  return { data, body: text.slice(m[0].length).trim() };
}
