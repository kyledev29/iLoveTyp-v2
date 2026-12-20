import { useEffect, useState } from "react";
import { HardDrive, ShieldAlert, SlidersHorizontal } from "lucide-react";
import { useI18n } from "../i18n";
import { updateSettings } from "../storage/settings";
import { navigate } from "../router";
import { Button, Logo } from "../components/ui";
import { StorageStatus } from "../components/StorageStatus";
import { OfflineProgress } from "../components/OfflineProgress";
import { purgeAppCaches, startOfflineDownload, useOfflineStatus } from "../offline/assets";
import { formatBytes } from "../storage/persistence";
import { ThemeLanguage } from "../components/SettingsDialog";

const TOTAL = 3;

function finishSetup() {
  updateSettings({ setupDone: true });
  navigate("/");
}

/** Screen behind Settings → Update. Repairs a broken offline state after a deployment:
    unregisters every old service worker, deletes the old app caches (never user data),
    reloads into a clean state and re-downloads the current build. */
function UpdateScreen() {
  const { t } = useI18n();
  const offline = useOfflineStatus();
  const [purge, setPurge] = useState<"clearing" | "cleared" | "offline">("clearing");
  // True once the download started by *this* update has finished. A "ready" status left over from before the old files were cleared
  // must not count, or the button would light up while the update is still running.
  const [downloaded, setDownloaded] = useState(false);

  const begin = () => {
    setPurge("clearing");
    setDownloaded(false);
    void (async () => {
      // Purging drops the local copy, so never do it without a network to re-download from.
      if (!navigator.onLine) { setPurge("offline"); return; }
      const removed = await purgeAppCaches();
      // Start from a clean page: no old worker, nothing served from a deleted cache.
      if (removed) { location.reload(); return; }
      setPurge("cleared");
      void startOfflineDownload().then(() => setDownloaded(true));
    })();
  };
  useEffect(begin, []);

  // Only the latest status is shown: once the download has finished (or failed), the
  // earlier "old files cleared" line is stale and would stack under the new result.
  const showPurgeMsg = offline.phase === "idle" || offline.phase === "checking" || offline.phase === "downloading";

  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-6 shadow-sm sm:p-9">
        <div className="mb-8 flex items-center gap-2.5"><Logo /><span className="font-semibold">{t("app.name")}</span></div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("setup.update.title")}</h1>
        <p className="mt-3 max-w-prose text-muted">{t("setup.update.body")}</p>
        <div className="mt-5 text-sm">
          {purge === "clearing" && <p className="text-muted">{t("setup.update.clearing")}</p>}
          {purge === "cleared" && showPurgeMsg && <p className="text-accent">{t("setup.update.cleared")}</p>}
          {purge === "offline" && (
            <div role="alert">
              <p className="text-danger">{t("setup.update.offlineWarning")}</p>
              <Button variant="primary" className="mt-3" onClick={begin}>{t("setup.offline.retry")}</Button>
            </div>
          )}
        </div>
        {purge !== "offline" && <OfflineProgress large onSkip={finishSetup} />}
        <div className="mt-8 flex justify-end">
          {/* Plain while the update is running, highlighted once it has finished: the natural next step. */}
          <Button variant={downloaded && offline.phase === "ready" ? "primary" : "ghost"} onClick={finishSetup}>{t("setup.update.back")}</Button>
        </div>
      </div>
    </main>
  );
}

function Wizard() {
  const { t } = useI18n();
  const [step, setStep] = useState(1);
  const [persisted, setPersisted] = useState<boolean | null>(null); // actual browser state, also when it was granted earlier
  const [asked, setAsked] = useState(false);

  const offline = useOfflineStatus();
  const [waiting, setWaiting] = useState(false); // wizard done, but the offline files are still downloading
  const offlineDone = offline.phase === "ready" || offline.phase === "unsupported";

  // Everything the app needs is downloaded in the background from the very first screen.
  useEffect(() => { void startOfflineDownload(); }, []);

  function finish() { if (offlineDone) finishSetup(); else setWaiting(true); }
  useEffect(() => { if (waiting && offlineDone) finishSetup(); }, [waiting, offlineDone]);

  if (waiting) {
    return (
      <main className="flex min-h-full items-center justify-center p-4">
        <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-6 shadow-sm sm:p-9">
          <div className="mb-8 flex items-center gap-2.5"><Logo /><span className="font-semibold">{t("app.name")}</span></div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("setup.offline.waitingTitle")}</h1>
          <p className="mt-3 text-muted">{t("setup.offline.waitingBody")}</p>
          <OfflineProgress large onSkip={finishSetup} />
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-6 shadow-sm sm:p-9">
        <div className="mb-8 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Logo />
            <span className="font-semibold">{t("app.name")}</span>
          </div>
          <div className="flex items-center gap-3" aria-label={t("setup.steps", { current: step, total: TOTAL })}>
            <div className="flex gap-1.5" aria-hidden="true">
              {Array.from({ length: TOTAL }, (_, i) => (
                <span key={i} className={`h-1.5 w-8 rounded-full ${i < step ? "bg-accent" : "bg-line"}`} />
              ))}
            </div>
          </div>
        </div>

        {step === 1 && (
          <section>
            <h1 className="text-2xl font-semibold tracking-tight">{t("setup.welcome.title")}</h1>
            <p className="mt-3 max-w-prose text-muted">{t("setup.welcome.body")}</p>
            {offline.phase !== "unsupported" && <p className="mt-3 max-w-prose text-sm text-muted">{t("setup.welcome.offlineNote", { size: offline.total ? ` (${formatBytes(offline.total)})` : "" })}</p>}
            <div role="note" className="mt-6 flex gap-3 rounded-md border border-line bg-sunken p-4">
              <ShieldAlert size={20} className="mt-0.5 shrink-0 text-accent" />
              <div>
                <p className="text-sm font-medium">{t("setup.welcome.noticeTitle")}</p>
                <p className="mt-1 text-sm text-muted">{t("setup.welcome.notice")}</p>
              </div>
            </div>
            <div className="mt-8 flex justify-end">
              <Button variant="primary" onClick={() => setStep(2)}>{t("setup.welcome.start")}</Button>
            </div>
          </section>
        )}

        {step === 2 && (
          <section>
            <div className="mb-3 flex items-center gap-2 text-accent"><HardDrive size={20} /></div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("setup.storage.title")}</h1>
            <p className="mt-3 text-muted">{t("setup.storage.body")}</p>
            <div className="mt-5"><StorageStatus showGranted={false} onPersisted={setPersisted} onResult={() => setAsked(true)} /></div>
            <p role={persisted === true || !asked ? "status" : "alert"} className={`mt-3 text-sm ${persisted === true || !asked ? "text-accent" : "text-danger"}`}>
              {persisted === true && t("setup.storage.granted")}
              {persisted !== true && asked && t("setup.storage.denied")}
            </p>
            <p className="mt-3 text-sm text-muted">{t("setup.storage.warning")}</p>
            <div className="mt-8 flex justify-between">
              <Button variant="ghost" onClick={() => setStep(1)}>{t("common.back")}</Button>
              <Button variant={persisted ? "primary" : "secondary"} onClick={() => setStep(3)}>
                {persisted ? t("common.continue") : t("setup.storage.continueAnyway")}
              </Button>
            </div>
          </section>
        )}

        {step === 3 && (
          <section>
            <div className="mb-3 flex items-center gap-2 text-accent"><SlidersHorizontal size={20} /></div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("setup.preferences.title")}</h1>
            <p className="mt-3 text-muted">{t("setup.preferences.body")}</p>
            <div className="mt-6"><ThemeLanguage /></div>
            <div className="mt-8 flex justify-between">
              <Button variant="ghost" onClick={() => setStep(2)}>{t("common.back")}</Button>
              <Button variant="primary" onClick={finish}>{t("setup.preferences.finish")}</Button>
            </div>
          </section>
        )}

        <OfflineProgress />
      </div>
    </main>
  );
}

export default function Setup({ update = false }: { update?: boolean }) {
  return update ? <UpdateScreen /> : <Wizard />;
}
