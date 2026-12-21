/** `@file` mentions in the chat composer. Pure text handling, so it can be tested without a browser. */

/** Project files named with @ in a message (longest exact path wins; trailing punctuation is not part of the name). */
export function findMentions(text: string, paths: readonly string[]): string[] {
  const known = new Set(paths);
  const found: string[] = [];
  for (const m of text.matchAll(/(^|[\s(["'])@(\S+)/g)) {
    let c = m[2];
    while (c && !known.has(c) && /[.,;:!?)\]}'"]$/.test(c)) c = c.slice(0, -1);
    if (known.has(c) && !found.includes(c)) found.push(c);
  }
  return found;
}

/** The `@word` being typed right before the caret, if any. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|[\s(["'])@([^\s@]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

const subsequence = (needle: string, hay: string) => { let i = 0; for (const ch of hay) if (ch === needle[i] && ++i === needle.length) return true; return needle.length === 0; };

/** Paths to offer for a query: file name starts with it, then path contains it, then letters in order. */
export function suggestPaths(paths: readonly string[], query: string, limit = 8): string[] {
  const q = query.toLowerCase();
  const base = (p: string) => p.slice(p.lastIndexOf("/") + 1).toLowerCase();
  const rank = (p: string) => { const l = p.toLowerCase(); return !q ? 0 : base(p).startsWith(q) ? 0 : l.includes(q) ? 1 : subsequence(q, l) ? 2 : 3; };
  return paths.map((p) => ({ p, r: rank(p) })).filter((x) => x.r < 3).sort((a, b) => a.r - b.r || a.p.length - b.p.length || a.p.localeCompare(b.p)).slice(0, limit).map((x) => x.p);
}

/** The text with the `@query` before the caret replaced by `@path `; returns the new text and caret. */
export function applyMention(text: string, caret: number, start: number, path: string): { text: string; caret: number } {
  const insert = `@${path} `;
  return { text: text.slice(0, start) + insert + text.slice(caret), caret: start + insert.length };
}
