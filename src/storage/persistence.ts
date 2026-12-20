export interface StorageInfo {
  persisted: boolean | null;
  used: number | null;
  quota: number | null;
  opfs: boolean;
}

export async function readStorageInfo(): Promise<StorageInfo> {
  const s = typeof navigator !== "undefined" ? navigator.storage : undefined;
  let persisted: boolean | null = null;
  let used: number | null = null;
  let quota: number | null = null;
  try {
    persisted = (await s?.persisted?.()) ?? null;
  } catch { /* unsupported */ }
  try {
    const e = await s?.estimate?.();
    used = e?.usage ?? null;
    quota = e?.quota ?? null;
  } catch { /* unsupported */ }
  return { persisted, used, quota, opfs: !!s && "getDirectory" in s };
}

/** Returns true if the browser granted persistent storage. */
export async function requestPersistence(): Promise<boolean> {
  const s = navigator.storage;
  if (!s?.persist) throw new Error("unsupported");
  // persist() is a browser decision, not necessarily a permission prompt.
  // Verify the resulting state as some browsers may resolve with false.
  const granted = await s.persist();
  if (granted) return true;
  return (await s.persisted?.()) ?? false;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
