import { offlineSupported } from "./assets";

/** Registers the service worker in production builds. Development builds never cache anything. */
export function registerServiceWorker() {
  if (!offlineSupported()) return;
  const base = new URL(import.meta.env.BASE_URL, location.href);
  addEventListener("load", () => {
    navigator.serviceWorker.register(new URL("sw.js", base), { scope: base.pathname }).catch(() => undefined);
  });
}
