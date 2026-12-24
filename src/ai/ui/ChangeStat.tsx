import { useI18n } from "../../i18n";
import type { FileChange } from "../tracked";

/** The small figure after a changed file: lines added and removed, or a word for a new, deleted or non-text file. */
export function ChangeStat({ change: c }: { change: FileChange }) {
  const { t } = useI18n();
  if (c.binary) return <span className="shrink-0 text-muted">{c.deleted ? t("ai.change.deleted") : c.created ? t("ai.change.created") : t("ai.change.binary")}</span>;
  return (
    <>
      {c.created && <span className="shrink-0 text-muted">{t("ai.change.created")}</span>}
      {c.deleted && <span className="shrink-0 text-muted">{t("ai.change.deleted")}</span>}
      <span className="shrink-0 text-emerald-600">+{c.added}</span><span className="shrink-0 text-danger">−{c.removed}</span>
    </>
  );
}
