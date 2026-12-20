/** Saves a blob through the browser's download mechanism. */
export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000); // large archives may still be streaming to disk
}

/** A name that is safe as a file or folder name on every OS. */
export function safeFileName(name: string, fallback = "project"): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|[. ]+$/g, "")
    .slice(0, 120)
    .trim();
  return cleaned || fallback;
}

/**
 * Returns `name` if it is free, otherwise `name (2)`, `name (3)`, … (before the extension).
 * `used` is updated; comparison ignores case because most file systems do.
 */
export function uniqueName(name: string, used: Set<string>, ext = ""): string {
  let candidate = name, n = 1;
  while (used.has((candidate + ext).toLowerCase())) candidate = `${name} (${++n})`;
  used.add((candidate + ext).toLowerCase());
  return candidate + ext;
}
