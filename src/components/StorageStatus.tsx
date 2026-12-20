import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { formatBytes, readStorageInfo, requestPersistence, type StorageInfo } from "../storage/persistence";
import { Button } from "./ui";

export function StorageStatus({ onResult, onPersisted, showGranted = true }: { onResult?: (granted: boolean) => void; onPersisted?: (persisted: boolean | null) => void; /** Set to false when the parent already shows its own "granted" message. */ showGranted?: boolean }) {
  const { t } = useI18n();
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<"granted" | "denied" | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const i = await readStorageInfo();
    setInfo(i);
    onPersisted?.(i.persisted);
  }, [onPersisted]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function request() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setResult(null);
    try {
      const granted = await requestPersistence();
      await refresh();
      const actual = await readStorageInfo();
      const success = granted || actual.persisted === true;
      setResult(success ? "granted" : "denied");
      onResult?.(success);
    } catch {
      setFailed(true);
      setResult(null);
      onResult?.(false);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  const row = (label: string, value: string, ok?: boolean) => (
    <div className="flex items-center justify-between gap-4 py-2.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className={`font-medium ${ok === false ? "text-danger" : ""}`}>{value}</dd>
    </div>
  );

  return (
    <div>
      <dl className="divide-y divide-line rounded-md border border-line px-4">
        {row(
          t("storageStatus.persistent"),
          info?.persisted == null ? t("storageStatus.unknown") : info.persisted ? t("storageStatus.granted") : t("storageStatus.notGranted"),
          info?.persisted === false ? false : undefined,
        )}
        {row(
          t("storageStatus.used"),
          info?.used != null && info.quota != null
            ? t("storageStatus.usedOf", { used: formatBytes(info.used), quota: formatBytes(info.quota) })
            : t("storageStatus.unknown"),
        )}
        {row(
          t("storageStatus.engine"),
          info ? (info.opfs ? t("storageStatus.supported") : t("storageStatus.unsupported")) : t("storageStatus.unknown"),
          info && !info.opfs ? false : undefined,
        )}
      </dl>
      {failed && <p role="alert" className="mt-3 text-sm text-danger">{t("storageStatus.requestFailed")}</p>}
      {result === "denied" && <p role="status" className="mt-3 text-sm text-muted">{t("storageStatus.requestDenied")}</p>}
      {showGranted && result === "granted" && <p role="status" className="mt-3 text-sm text-accent">{t("setup.storage.granted")}</p>}
      {info?.persisted !== true && (
        <Button type="button" variant="primary" className="mt-4" onClick={request} disabled={busy}>
          {busy ? t("storageStatus.requesting") : t("setup.storage.allow")}
        </Button>
      )}
    </div>
  );
}
