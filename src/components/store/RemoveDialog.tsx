import { useState } from "react";
import { useI18n } from "../../i18n";
import { dependentsOf, uninstall } from "../../packages/manager";
import type { PkgMeta } from "../../packages/store";
import { Dialog } from "../Dialog";
import { Button } from "../ui";

export function RemoveDialog({ rec, records, onClose }: { rec: PkgMeta; records: PkgMeta[]; onClose: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const users = dependentsOf(records, rec.spec).map((r) => `${r.spec.name} ${r.spec.version}`);
  const label = `${rec.spec.name} ${rec.spec.version}`;
  return (
    <Dialog
      title={t("store.remove.title", { name: label })}
      onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="danger" disabled={busy} onClick={async () => { setBusy(true); await uninstall(rec.spec); onClose(); }}>{t("store.action.remove")}</Button>
      </>}
    >
      <div className="space-y-3 text-sm text-muted">
        <p>{t("store.remove.body")}</p>
        {users.length > 0 && <p className="text-fg">{t("store.remove.usedBy", { names: users.join(", ") })}</p>}
      </div>
    </Dialog>
  );
}
