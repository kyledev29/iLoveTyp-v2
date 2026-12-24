import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import css from "../preview/html/ui.css?raw";
import { actionMessage, buildSrcdoc, parseFrameMessage, SANDBOX } from "../preview/html/sandbox";

export interface FrameHandlers {
  /** A button or form of the page speaks in the chat. Returns false when the AI cannot take it now. */
  onSend: (message: string) => boolean;
  onOpen: (path: string) => void;
}
interface Props extends FrameHandlers {
  source: string;
  title: string;
  dark: boolean;
  /** The project file shown; left out for a widget of the chat. */
  path?: string;
  /** Grow with the content (widgets), instead of filling the parent. */
  autoHeight?: boolean;
  zoom?: number;
}

const WIDGET_HEAD = '<link rel="stylesheet" href="ilovetyp.css"><style>body{padding:.75rem}</style>';
const MAX_HEIGHT = 560;

export function SandboxFrame({ source, title, dark, path, autoHeight, zoom, onSend, onOpen }: Props) {
  const { t } = useI18n();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  const [busy, setBusy] = useState(false);
  const doc = useMemo(() => buildSrcdoc(autoHeight ? source + WIDGET_HEAD : source, css, dark ? "dark" : "light"), [source, dark, autoHeight]);
  const handlers = useRef({ onSend, onOpen });
  handlers.current = { onSend, onOpen };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const el = frame.current;
      if (!el || e.source !== el.contentWindow) return;
      const a = parseFrameMessage(e.data);
      if (!a) return;
      if (a.kind === "height") return setHeight(a.height);
      // A click in a frame also activates this window, and leaves the focus on the frame.
      if (!(navigator.userActivation?.isActive ?? true) || document.activeElement !== el) return;
      if (a.kind === "open") return handlers.current.onOpen(a.path);
      const message = actionMessage(a, path);
      if (message) setBusy(!handlers.current.onSend(message));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [path]);

  return (
    <div className={autoHeight ? "" : "flex h-full flex-col"}>
      <iframe ref={frame} title={title} sandbox={SANDBOX} srcDoc={doc} referrerPolicy="no-referrer"
        className={autoHeight ? "block w-full rounded-md border border-line" : "min-h-0 flex-1 border-0"}
        style={{ zoom, ...(autoHeight ? { height: Math.min(height + 2, MAX_HEIGHT) } : {}) }} />
      {busy && <p role="status" className="shrink-0 px-2.5 py-1.5 text-xs text-danger">{t("editor.html.busy")}</p>}
    </div>
  );
}
