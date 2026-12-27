import { useRoute } from "./router";
import { Suspense, lazy, useEffect } from "react";
import { useIsMobile, useSettings } from "./storage/settings";
import { startOfflineDownload } from "./offline/assets";
import Setup from "./pages/Setup";
import Dashboard from "./pages/Dashboard";
import Editor from "./pages/Editor";

const Packages = lazy(() => import("./pages/Packages"));
const Generate = lazy(() => import("./pages/Generate"));

export default function App() {
  const { setupDone } = useSettings();
  const route = useRoute();
  const mobile = useIsMobile();
  // Returning users: finish or update the offline files quietly in the background.
  // Skipped on the setup screen: its update mode purges every cache first and would
  // race against a download started here.
  useEffect(() => { if (setupDone && !route.startsWith("/setup")) void startOfflineDownload(); }, [setupDone, route]);
  useEffect(() => { document.documentElement.dataset.layout = mobile ? "mobile" : "desktop"; }, [mobile]);

  const m = route.match(/^\/project\/([\w-]+)$/);
  if (m) return <Editor key={m[1]} id={m[1]} />;
  // First visit: always show the setup wizard until it is completed.
  // #/setup?update=1 is the repair screen behind Settings → Update.
  if (!setupDone || route.startsWith("/setup")) {
    const update = new URLSearchParams(route.split("?")[1] ?? "").get("update") === "1";
    return <Setup update={update} />;
  }
  if (/^\/packages(\/|\?|$)/.test(route)) return <Suspense fallback={null}><Packages route={route} /></Suspense>;
  if (/^\/generate(\?|$)/.test(route)) return <Suspense fallback={null}><Generate route={route} /></Suspense>;
  return <Dashboard />;
}
