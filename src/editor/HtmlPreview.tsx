import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { Button } from "../components/ui";
import css from "../preview/html/ui.css?raw";
import { buildSrcdoc, parseFormMessage, SANDBOX, type FormSubmission } from "../preview/html/sandbox";

interface Props {
  source: string;
  path: string;
  dark: boolean;
  zoom: number;
  /** The user agreed to send what the form returned to the AI. Returns false when it cannot take it now. */
  onSubmit: (path: string, s: FormSubmission) => boolean;
}

export function HtmlPreview({ source, path, dark, zoom, onSubmit }: Props) {
  const { t } = useI18n();
  const frame = useRef<HTMLIFrameElement>(null);
  const [pending, setPending] = useState<FormSubmission | null>(null);
  const [busy, setBusy] = useState(false);
  // The page restarts when its text changes, so wait for a pause in the typing (or in the AI's writing).
  const [text, setText] = useState(source);
  useEffect(() => { const id = window.setTimeout(() => setText(source), 400); return () => window.clearTimeout(id); }, [source]);
  const doc = useMemo(() => buildSrcdoc(text, css, dark ? "dark" : "light"), [text, dark]);

  useEffect(() => { setPending(null); setBusy(false); }, [path]);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const s = parseFormMessage(e.data);
      if (s) { setPending(s); setBusy(false); }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <iframe key={path} ref={frame} title={path} sandbox={SANDBOX} srcDoc={doc} referrerPolicy="no-referrer"
        className="min-h-0 flex-1 border-0" style={{ zoom }} />
      {pending && (
        <div className="max-h-48 shrink-0 overflow-auto border-t border-line bg-surface p-2.5 text-xs">
          <p className="font-medium">{t("editor.html.confirm")}</p>
          <pre className="my-1.5 whitespace-pre-wrap break-words text-muted">{JSON.stringify(pending.data, null, 2)}</pre>
          {busy && <p className="mb-1.5 text-danger">{t("editor.html.busy")}</p>}
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => { if (onSubmit(path, pending)) setPending(null); else setBusy(true); }}>{t("editor.html.send")}</Button>
            <Button variant="ghost" onClick={() => setPending(null)}>{t("editor.html.cancel")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
