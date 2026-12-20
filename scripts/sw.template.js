/* iLoveTyp service worker (generated into dist/sw.js at build time).
   The page downloads the files into the cache "ilovetyp-<version>" (so it can show progress);
   this worker only serves them, cache first, so the app starts and runs without a network.

   Version isolation rules (these prevented a mixed-version state that used to break
   parts of the app offline right after a new deployment):
   - Every worker serves ONLY its own "ilovetyp-<version>" cache, never another version's.
   - No clients.claim(): pages opened by an older worker keep that worker until they reload,
     so a running page and its assets always come from the same version.
   - The cached app shell is served only once this version finished downloading, and a shell
     is stored only while it still belongs to this worker's version. */
const VERSION = "__VERSION__";
const CACHE = "ilovetyp-" + VERSION;
const INDEX = new URL("index.html", self.registration.scope).href;
// Cloudflare Pages may redirect /index.html to /. Fetch the canonical app root
// and store its response under the index.html cache key instead.
const APP_SHELL = new URL("./", self.registration.scope).href;
const MANIFEST = new URL("precache-manifest.json", self.registration.scope).href;

self.addEventListener("install", () => self.skipWaiting());
// Deliberately no clients.claim(): claiming would put a worker of version B in front of
// pages still running version A, whose later requests (lazy chunks, engine wasm) would
// then miss B's cache and fail offline.
self.addEventListener("activate", () => {});

// The page asks which version this worker serves before it deletes old caches.
self.addEventListener("message", (e) => {
  if (e.data === "ilovetyp:version" && e.source) e.source.postMessage({ type: "ilovetyp:version", version: VERSION });
});

// Own cache only. (The previous fallback to caches.match() searched every cache of the
// origin and could answer a request of the new version with a file of an older one.)
// ignoreVary: module scripts and workers send an Origin header, which a "Vary: Origin"
// response would otherwise refuse to match against the copy we stored.
async function lookup(request, options) {
  return (await caches.open(CACHE)).match(request, { ...options, ignoreVary: true });
}

// The manifest is written last by the updater: its presence marks the cache as complete.
const cacheComplete = () => lookup(MANIFEST, { ignoreSearch: true }).then(Boolean);

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // The manifest is how the page detects a new version: network first, cache when offline.
  if (url.pathname.endsWith("/precache-manifest.json")) {
    e.respondWith(fetch(req).catch(() => lookup(MANIFEST, { ignoreSearch: true }).then((r) => r || Response.error())));
    return;
  }

  // Navigations get the app shell. It is never refreshed from a newer deployment here:
  // storing a new shell in this (old) cache used to leave the cache with a shell whose
  // hashed files did not exist yet, breaking offline starts after an update.
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      const cached = await lookup(INDEX);
      // Do not reuse a legacy /index.html -> / redirect response from an older cache.
      const usable = cached && !cached.redirected ? cached : null;
      const hit = usable && (await cacheComplete()) ? usable : null;
      const res = hit ? null : await fetch(APP_SHELL, { cache: "no-store", redirect: "error" }).catch(() => null);
      if (res && res.ok && !res.redirected) {
        // Store the shell only while it still belongs to this worker's version.
        try {
          const m = await fetch(MANIFEST, { cache: "no-store" });
          if (m.ok && (await m.json()).version === VERSION) await (await caches.open(CACHE)).put(INDEX, res.clone());
        } catch { /* offline or version unknown: serve without caching */ }
      }
      // Offline with a still-incomplete cache: a same-version shell beats a browser error page.
      return hit || res || usable || Response.error();
    })());
    return;
  }

  e.respondWith((async () => {
    // A cache:"reload" request is used by the offline updater to refresh files.
    // Do not satisfy it from cache, or stable asset URLs (notably wasm/compiler/part-XX.bin)
    // can never be updated.
    if (req.cache !== "reload" && req.cache !== "no-store") {
      const hit = await lookup(req);
      if (hit) return hit;
    }
    const res = await fetch(req);
    // The updater uses cache:"reload" and writes verified responses to the cache itself.
    // Do not also overwrite the active cache before the update commits.
    if (req.cache !== "reload" && res.ok && res.type === "basic") {
      (await caches.open(CACHE)).put(req, res.clone());
    }
    return res;
  })());
});
