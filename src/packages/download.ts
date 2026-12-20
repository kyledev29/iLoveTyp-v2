import { REGISTRY_URL } from "./config";
import type { PkgSpec } from "./store";

export class DownloadError extends Error {
  constructor(public code: "offline" | "not-found" | "http" | "corrupt" | "network", message: string) { super(message); }
}

/**
 * Downloads `<name>-<version>.tar.gz` from the official registry. `onProgress` gets (received, total);
 * total is 0 when the server does not announce a length. Only the `preview` namespace is downloadable.
 */
export async function downloadTarball(spec: PkgSpec, onProgress?: (received: number, total: number) => void, signal?: AbortSignal): Promise<Uint8Array> {
  if (spec.namespace !== "preview") throw new DownloadError("not-found", `Namespace @${spec.namespace} cannot be downloaded`);
  let res: Response;
  try {
    res = await fetch(`${REGISTRY_URL}/${spec.name}-${spec.version}.tar.gz`, { signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new DownloadError(navigator.onLine ? "network" : "offline", e instanceof Error ? e.message : String(e));
  }
  if (res.status === 404) throw new DownloadError("not-found", "This version does not exist in the registry");
  if (!res.ok) throw new DownloadError("http", `The registry answered HTTP ${res.status}`);

  const total = Number(res.headers.get("content-length")) || 0;
  let data: Uint8Array;
  if (res.body && onProgress) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onProgress(received, total);
    }
    data = new Uint8Array(received);
    let off = 0;
    for (const c of chunks) { data.set(c, off); off += c.length; }
  } else {
    data = new Uint8Array(await res.arrayBuffer());
  }
  if (data.length < 2 || data[0] !== 0x1f || data[1] !== 0x8b) throw new DownloadError("corrupt", "The downloaded file is not a valid package archive");
  return data;
}
