import { useState } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { useI18n } from "../../i18n";
import { navigate } from "../../router";
import type { CatalogEntry } from "../../packages/catalog";
import { useInstalled, useOnline } from "../../packages/manager";
import { specKey } from "../../packages/store";
import { createProjectFromTemplate } from "../../packages/template";
import { Dialog } from "../Dialog";
import { Button } from "../ui";

/** "pkg-name" becomes "pkg name project". */
export const suggestProjectName = (pkg: string) => `${pkg.replace(/-/g, " ")} project`;

function CreateProjectDialog({ entry, onClose }: { entry: CatalogEntry; onClose: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(() => suggestProjectName(entry.name));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState("");

  async function create() {
    if (!name.trim() || busy || !entry.template) return;
    setBusy(true); setError("");
    try {
      const id = await createProjectFromTemplate({ namespace: "preview", name: entry.name, version: entry.version }, entry.template, name.trim(), (d, n) => setProgress([d, n]));
      navigate(`/project/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Dialog title={t("store.template.title", { name: entry.name })} onClose={busy ? () => undefined : onClose}
      footer={<>
        <Button variant="ghost" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={!name.trim() || busy} onClick={() => void create()}>
          {busy && <Loader2 size={15} className="animate-spin" />}{busy ? t("store.template.creating") : t("store.action.createProject")}
        </Button>
      </>}>
      <form onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <label htmlFor="tpl-name" className="mb-1.5 block text-sm font-medium">{t("project.nameLabel")}</label>
        <input id="tpl-name" autoFocus onFocus={(e) => e.currentTarget.select()} value={name} disabled={busy} onChange={(e) => setName(e.target.value)}
          className="w-full rounded-md border border-line bg-bg px-3 py-2 text-sm" />
        <p className="mt-3 text-sm text-muted">{t("store.template.hint", { entry: entry.template?.entrypoint ?? "main.typ" })}</p>
        {busy && progress && <p className="mt-2 text-sm text-muted" aria-live="polite">{t("store.template.progress", { done: progress[0], total: progress[1] })}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{t("store.template.failed", { message: error })}</p>}
      </form>
    </Dialog>
  );
}

/** "Create project" button with its naming dialog. Only meaningful for entries that have a template. */
export function CreateProjectButton({ entry, size = "md", disabled, className = "" }: { entry: CatalogEntry; size?: "sm" | "md"; disabled?: boolean; className?: string }) {
  const { t } = useI18n();
  const online = useOnline();
  const { index } = useInstalled();
  const [open, setOpen] = useState(false);
  if (!entry.template) return null;
  // An installed template is on this device, so it can be used without a connection.
  const onDevice = index.has(specKey({ namespace: "preview", name: entry.name, version: entry.version }));
  const blocked = disabled ?? (!online && !onDevice);
  return (
    <>
      <Button variant="primary" disabled={blocked} title={blocked ? t("store.offlineHint") : undefined} className={`${size === "sm" ? "!px-3 !py-1.5" : ""} ${className}`} onClick={() => setOpen(true)}>
        {t("store.action.createProject")}
      </Button>
      {/* Portal: the dialog must not sit inside a card's stacking context. */}
      {open && createPortal(<CreateProjectDialog entry={entry} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
