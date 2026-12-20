import { CheckCircle2, CloudOff, Loader2 } from "lucide-react";
import { useI18n } from "../i18n";
import { startOfflineDownload, useOfflineStatus } from "../offline/assets";
import { formatBytes } from "../storage/persistence";
import { Button } from "./ui";

/** Progress of the offline download. `large` is the full-page variant used while the user waits. */
export function OfflineProgress({ large, onSkip }: { large?: boolean; onSkip?: () => void }) {
  const { t } = useI18n();
  const s = useOfflineStatus();
  const percent = s.total ? Math.min(100, Math.floor((s.loaded / s.total) * 100)) : 0;

  if (s.phase === "idle") return null;
  const failed = s.phase === "error";

  return (
    <div className={large ? "mt-6" : "mt-7 border-t border-line pt-4"} aria-live="polite">
      {s.phase === "unsupported" && <p className="flex gap-2 text-sm text-muted"><CloudOff size={16} className="mt-0.5 shrink-0" />{t("setup.offline.unsupported")}</p>}
      {s.phase === "ready" && <p className="flex items-center gap-2 text-sm text-accent"><CheckCircle2 size={16} />{t("setup.offline.ready")}</p>}
      {(s.phase === "checking" || s.phase === "downloading") && (
        <div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="flex items-center gap-2"><Loader2 size={16} className="animate-spin text-accent" />
              {s.phase === "checking" && !s.total ? t("setup.offline.checking") : t("setup.offline.downloading", { percent })}</span>
            {s.total > 0 && <span className="text-xs tabular-nums text-muted">{t("setup.offline.progress", { loaded: formatBytes(s.loaded), total: formatBytes(s.total) })}</span>}
          </div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t("setup.offline.checking")}
            className={`mt-2 overflow-hidden rounded-full bg-line ${large ? "h-3" : "h-1.5"}`}>
            <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}
      {failed && (
        <div role="alert" className="text-sm">
          <p className="text-danger">{s.error === "offline" ? t("setup.offline.offlineError") : t("setup.offline.networkError")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void startOfflineDownload()}>{t("setup.offline.retry")}</Button>
            {onSkip && <Button onClick={onSkip}>{t("setup.offline.skip")}</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
