import { parseVPath } from "./history";

export interface Preview { path: string; text: string }

const completeLines = (s: string) => s.slice(0, s.lastIndexOf("\n") + 1);

/**
 * What a file should look like while the model is still writing the arguments of `write_file` or `edit_file`.
 * `partial` is the JSON parsed so far; `base` gives a file's text before this call touched it.
 * Returns null while there is nothing safe to show yet.
 */
export function previewFor(name: string, partial: unknown, base: (path: string) => string | null): Preview | null {
  if (!partial || typeof partial !== "object") return null;
  const a = partial as Record<string, unknown>;
  const v = typeof a.path === "string" ? parseVPath(a.path) : null;
  const path = v && "kind" in v && v.kind === "main" && v.path ? v.path : null; // only the project can be written
  if (!path) return null;

  if (name === "write_file") {
    if (typeof a.content !== "string") return null;
    const text = completeLines(a.content); // whole lines only: a half-typed line would only make the preview flicker
    return text ? { path, text } : null;
  }
  if (name === "edit_file") {
    if (typeof a.old_str !== "string" || typeof a.new_str !== "string" || !a.old_str) return null;
    const text = base(path);
    if (text === null) return null;
    const at = text.indexOf(a.old_str);
    if (at === -1 || text.indexOf(a.old_str, at + 1) !== -1) return null; // the tool will report this; do not guess
    return { path, text: text.slice(0, at) + a.new_str + text.slice(at + a.old_str.length) };
  }
  return null;
}
