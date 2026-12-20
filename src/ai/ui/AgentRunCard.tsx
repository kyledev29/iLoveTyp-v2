import { AlertTriangle, CheckCircle2, Loader2, Square, Undo2, X, XCircle } from "lucide-react";
import { useI18n } from "../../i18n";
import { Button } from "../../components/ui";
import { continueRun, dismissRun, revertRun, stopRun, type RunView, type StepView } from "../store";

type T = ReturnType<typeof useI18n>["t"];
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** One line for a tool call: what the agent did. */
function toolLabel(t: T, s: StepView): string {
  const a = (s.input ?? {}) as Record<string, unknown>;
  switch (s.name) {
    case "list_files": return t("ai.tool.list_files");
    case "read_file": return t("ai.tool.read_file", { path: str(a.path) });
    case "edit_file": return t("ai.tool.edit_file", { path: str(a.path) });
    case "write_file": return t("ai.tool.write_file", { path: str(a.path) });
    case "search": return t("ai.tool.search", { query: str(a.query) });
    case "compile": return t("ai.tool.compile");
    case "search_packages": return t("ai.tool.search_packages", { query: str(a.query) });
    case "read_package_readme": return t("ai.tool.read_package_readme", { name: str(a.name) });
    case "read_skill": return t("ai.tool.read_skill", { name: str(a.name) });
    case "finish_task": return t("ai.tool.finish_task");
    default: return s.name ?? "";
  }
}

export function AgentRunCard({ run, onSettings }: { run: RunView; onSettings: () => void }) {
  const { t } = useI18n();
  const running = run.status === "running";
  const err = run.error;
  const icon = running ? <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-accent" />
    : run.status === "done" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" />
    : run.status === "error" ? <XCircle size={16} className="mt-0.5 shrink-0 text-danger" />
    : <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-500" />;
  const title = running ? t("ai.running", { round: Math.max(1, run.round), max: run.maxRounds })
    : run.status === "done" ? t("ai.done")
    : run.status === "gave_up" ? t("ai.gaveUp")
    : run.status === "limit" ? t("ai.limit", { n: run.maxRounds })
    : run.status === "aborted" ? t("ai.stopped")
    : t(`ai.errors.${err?.code ?? "unknown"}`);
  const detail = run.status === "error" && err && err.code !== "not-configured" && err.detail ? err.detail.slice(0, 300) : "";
  const steps = run.steps.filter((s) => s.kind === "tool" && s.name !== "finish_task");

  return (
    <div className="border-b border-line bg-sunken/60 p-3 text-sm">
      <div className="flex gap-2">
        {icon}
        <div className="min-w-0 flex-1">
          <div className="font-medium">{title}</div>
          {run.summary && !running && <p className="mt-1 whitespace-pre-wrap break-words text-muted">{run.summary}</p>}
          {detail && <p className="mt-1 break-words text-xs text-muted">{detail}</p>}
        </div>
        {running
          ? <button onClick={stopRun} title={t("ai.stop")} aria-label={t("ai.stop")} className="shrink-0 rounded p-1 text-muted hover:bg-bg hover:text-fg"><Square size={14} /></button>
          : <button onClick={dismissRun} title={t("ai.dismiss")} aria-label={t("ai.dismiss")} className="shrink-0 rounded p-1 text-muted hover:bg-bg hover:text-fg"><X size={14} /></button>}
      </div>

      {run.status === "limit" && <div className="mt-2 flex gap-2"><Button variant="primary" onClick={() => void continueRun()}>{t("ai.continue")}</Button><Button variant="ghost" onClick={dismissRun}>{t("ai.dismiss")}</Button></div>}
      {err?.code === "not-configured" && <div className="mt-2"><Button onClick={onSettings}>{t("ai.openSettings")}</Button></div>}

      {!running && (run.changes.length > 0 || run.reverted) && (
        <div className="mt-2">
          {run.reverted
            ? <p className="text-xs text-muted">{t("ai.reverted")}</p>
            : <>
                <ul className="space-y-0.5 text-xs">
                  {run.changes.map((c) => (
                    <li key={c.path} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono">{c.path}</span>
                      <span className="shrink-0 text-emerald-600">+{c.added}</span><span className="shrink-0 text-danger">−{c.removed}</span></li>
                  ))}
                </ul>
                <button onClick={() => void revertRun()} className="mt-2 inline-flex items-center gap-1 text-xs text-muted hover:text-fg"><Undo2 size={13} />{t("ai.undo")}</button>
              </>}
        </div>
      )}

      {steps.length > 0 && (
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer select-none">{t("ai.steps", { count: steps.length })}</summary>
          <ul className="mt-1 space-y-0.5">
            {steps.map((s) => (
              <li key={s.id} className={`flex gap-1.5 ${s.failed ? "text-danger" : ""}`} title={s.output?.split("\n")[0]}>
                <span className="shrink-0">{!s.done ? "…" : s.failed ? "✗" : "✓"}</span><span className="min-w-0 break-words">{toolLabel(t, s)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
