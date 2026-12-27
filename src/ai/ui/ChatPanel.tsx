import { SandboxFrame } from "../../editor/SandboxFrame";
import { useIsDark } from "../../storage/settings";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowUp, CheckCircle2, FileText, Loader2, Paperclip, Plus, Sparkles, Square, Undo2, X } from "lucide-react";
import { useI18n } from "../../i18n";
import { Button } from "../../components/ui";
import { AttachmentError, prepareAttachment, type AttachErrorCode } from "../attachments";
import { clearChat, continueChat, getChat, isChatRunning, sendChat, setChat, stopChat, undoLastTurn, useChat, type Pending, type Turn } from "../chatStore";
import { useAiOwner } from "../lock";
import { applyMention, findMentions, mentionQuery, suggestPaths } from "../mentions";
import { activeProfile, EFFORTS, isConfigured, setActiveProfile, setEffort, useAiSettings, type Effort } from "../settings";
import type { AgentServices, AgentWorkspace, MissingPkg, Problem } from "../types";
import { ChangeStat } from "./ChangeStat";
import { Md } from "./Md";
import { stepPath, toolLabel } from "./labels";

const MAX_FILES = 5;
const EFFORT_LABELS: Record<Effort, string> = { "provider-default": "Default", none: "None", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max" };

interface Props {
  projectId: string;
  ws: AgentWorkspace;
  services: AgentServices;
  /** Text files of the project, offered when the user types @. */
  paths: string[];
  problems: Problem[];
  missing: MissingPkg[];
  /** Language name for the model, e.g. "Vietnamese". */
  language: string;
  onOpenFile: (path: string, line?: number) => void;
  onSettings: () => void;
  /** A button or form of a widget speaks in the chat. */
  onSend: (message: string) => boolean;
}

export function ChatPanel(props: Props) {
  const { t } = useI18n();
  const chat = useChat();
  const owner = useAiOwner();
  const running = isChatRunning(chat);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Follow the conversation while it grows, unless the user scrolled up to read.
  useLayoutEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; });
  const onScroll = () => { const el = scroller.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-3">
        <h2 className="text-sm font-semibold">{t("editor.panels.chat")}</h2>
        <button onClick={() => { stick.current = true; void clearChat(); }} disabled={running || chat.turns.length === 0} title={t("ai.chat.newTitle")} aria-label={t("ai.chat.newTitle")}
          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted hover:bg-sunken hover:text-fg disabled:opacity-40"><Plus size={13} />{t("ai.chat.new")}</button>
      </div>
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
        {chat.turns.length === 0
          ? <EmptyState onPick={(text) => setChat({ draft: text })} />
          : chat.turns.map((turn, i) => <TurnView key={turn.id} turn={turn} last={i === chat.turns.length - 1} live={chat.live === turn.id} onOpenFile={props.onOpenFile} onSettings={props.onSettings} onSend={props.onSend} />)}
      </div>
      <Composer {...props} running={running} debugBusy={owner === "debug"} />
    </div>
  );
}

function EmptyState({ onPick }: { onPick: (text: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="px-4 py-8 text-center">
      <Sparkles size={22} className="mx-auto text-accent" />
      <h3 className="mt-2 text-sm font-semibold">{t("ai.chat.emptyTitle")}</h3>
      <p className="mx-auto mt-1 max-w-xs text-xs text-muted">{t("ai.chat.emptyText")}</p>
      <div className="mt-4 flex flex-col gap-1.5">
        {(["s1", "s2", "s3"] as const).map((k) => (
          <button key={k} onClick={() => onPick(t(`ai.chat.${k}`))} className="rounded-md border border-line px-3 py-2 text-left text-xs hover:bg-sunken">{t(`ai.chat.${k}`)}</button>
        ))}
      </div>
    </div>
  );
}

/** A successful show_file call: only its button is drawn. */
const shown = (s: Turn["steps"][number]) => s.name === "show_file" && !!s.done && !s.failed;

function TurnView({ turn, last, live, onOpenFile, onSettings, onSend }: { turn: Turn; last: boolean; live: boolean; onOpenFile: (p: string, line?: number) => void; onSettings: () => void; onSend: (message: string) => boolean }) {
  const dark = useIsDark();
  const { t } = useI18n();
  const running = turn.status === "running";
  // Put a page that was just made in front of the user.
  const show = live && last && turn.status === "done" ? turn.changes.find((c) => c.created && /\.html?$/i.test(c.path))?.path : undefined;
  useEffect(() => { if (show) onOpenFile(show); }, [show]); // eslint-disable-line react-hooks/exhaustive-deps
  const err = turn.error;
  return (
    <div className="space-y-2 border-b border-line px-3 py-3 text-sm">
      <div className="rounded-lg bg-sunken px-3 py-2">
        <p className="whitespace-pre-wrap break-words">{turn.text}</p>
        {turn.attachments.length > 0 && (
          <ul className="mt-1.5 flex flex-wrap gap-1">
            {turn.attachments.map((a) => <li key={a.name} className="inline-flex max-w-full items-center gap-1 rounded border border-line bg-bg px-1.5 py-0.5 text-xs"><Paperclip size={11} /><span className="truncate">{a.name}</span></li>)}
          </ul>
        )}
      </div>

      {turn.steps.map((s, i) => {
        if (s.kind === "text") return <Md key={s.id} text={s.text ?? ""} />;
        const widget = s.name === "show_widget" && s.done && !s.failed ? (s.input as { title?: string; html?: string } | undefined) : undefined;
        if (widget?.html) return <SandboxFrame key={s.id} source={widget.html} title={widget.title ?? "widget"} dark={dark} autoHeight onSend={onSend} onOpen={onOpenFile} />;
        if (shown(s)) {
          if (i > 0 && shown(turn.steps[i - 1])) return null; // drawn with the first of its row
          const end = turn.steps.findIndex((x, k) => k > i && !shown(x));
          return (
            <div key={s.id} className="flex flex-wrap gap-1.5">
              {turn.steps.slice(i, end === -1 ? undefined : end).map((x) => (
                <button key={x.id} onClick={() => onOpenFile(stepPath(x), (x.input as { line?: number } | undefined)?.line)} title={t("ai.chat.openFile", { path: stepPath(x) })}
                  className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-line px-2.5 text-[13px] text-fg hover:bg-sunken">
                  <FileText size={14} className="shrink-0 text-accent" /><span className="truncate">{stepPath(x)}</span>
                </button>
              ))}
            </div>
          );
        }
        const path = stepPath(s);
        const body = <><span className="shrink-0">{!s.done ? "…" : s.failed ? "✗" : "✓"}</span><span className="min-w-0 break-words">{toolLabel(t, s)}</span></>;
        const cls = `flex gap-1.5 text-xs ${s.failed ? "text-danger" : "text-muted"}`;
        return path && s.done && !s.failed && s.name !== "read_file"
          ? <button key={s.id} onClick={() => onOpenFile(path)} title={t("ai.chat.openFile", { path })} className={`${cls} w-full text-left hover:text-fg`}>{body}</button>
          : <div key={s.id} className={cls} title={s.output?.split("\n")[0]}>{body}</div>;
      })}

      {running && (
        <div className="flex items-center gap-2 text-xs text-muted">
          <Loader2 size={14} className="animate-spin text-accent" />{t("ai.chat.round", { round: Math.max(1, turn.round) })}
          <button onClick={stopChat} title={t("ai.chat.stop")} aria-label={t("ai.chat.stop")} className="ml-auto rounded border border-danger/30 bg-danger/10 text-danger hover:bg-danger/20 p-1"><Square size={12} /></button>
        </div>
      )}
      {turn.status === "limit" && (
        <div className="rounded-md border border-line bg-sunken/60 p-2.5">
          <p className="flex items-start gap-1.5 text-xs"><AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-500" />{t("ai.limit")}</p>
          {live && last ? <div className="mt-2"><Button variant="primary" onClick={() => void continueChat()}>{t("ai.continue")}</Button></div> : <p className="mt-1 text-xs text-muted">{t("ai.chat.limitNote")}</p>}
        </div>
      )}
      {turn.status === "aborted" && <p className="text-xs text-muted">{t("ai.stopped")}</p>}
      {turn.status === "error" && err && (
        <div className="rounded-md border border-danger/40 p-2.5 text-xs">
          <p className="flex items-start gap-1.5 text-danger"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{t(`ai.errors.${err.code}`)}</p>
          {err.code !== "not-configured" && err.detail && <p className="mt-1 break-words text-muted">{err.detail.slice(0, 300)}</p>}
          {err.code === "not-configured" && <div className="mt-2"><Button onClick={onSettings}>{t("ai.openSettings")}</Button></div>}
        </div>
      )}

      {!running && (turn.changes.length > 0 || turn.reverted) && (
        <div className="rounded-md border border-line p-2">
          {turn.reverted
            ? <p className="text-xs text-muted">{t("ai.reverted")}</p>
            : <>
                <ul className="space-y-0.5 text-xs">
                  {turn.changes.map((c) => (
                    <li key={c.path} className="flex items-center gap-2">
                      <button onClick={() => !c.deleted && onOpenFile(c.path)} className="min-w-0 flex-1 truncate text-left font-mono hover:text-accent" title={t("ai.chat.openFile", { path: c.path })}>{c.path}</button>
                      <ChangeStat change={c} />
                    </li>
                  ))}
                </ul>
                {live && last && <button onClick={() => void undoLastTurn()} className="mt-1.5 inline-flex items-center gap-1 text-xs text-muted hover:text-fg"><Undo2 size={13} />{t("ai.undo")}</button>}
              </>}
        </div>
      )}
      {!running && turn.status === "done" && turn.usage.input + turn.usage.output > 0 && <p className="flex items-center gap-1 text-[11px] text-muted"><CheckCircle2 size={11} />{t("ai.chat.usage", { input: turn.usage.input, output: turn.usage.output })}</p>}
    </div>
  );
}

function Composer({ projectId, ws, services, paths, problems, missing, language, running, debugBusy, onSettings }: Props & { running: boolean; debugBusy: boolean }) {
  const { t } = useI18n();
  const chat = useChat();
  const ai = useAiSettings();
  const profile = activeProfile(ai);
  const configured = isConfigured(profile);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [index, setIndex] = useState(0);
  const text = chat.draft;

  // Grow with the text, up to a limit.
  useLayoutEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 160) + "px"; } }, [text]);

  const mention = useMemo(() => mentionQuery(text, caret), [text, caret]);
  const options = useMemo(() => (mention ? suggestPaths(paths, mention.query) : []), [mention, paths]);
  useEffect(() => setIndex(0), [mention?.query]);

  const pending = chat.pending;
  const hasError = pending.some((p) => p.state === "error");
  const reading = pending.some((p) => p.state === "reading");
  const canSend = configured && !running && !debugBusy && !reading && !hasError && (text.trim() !== "" || pending.length > 0);

  const addFiles = useCallback(async (files: File[]) => {
    const room = MAX_FILES - getChat().pending.length;
    const take = files.slice(0, Math.max(0, room));
    const caps = { images: !!profile?.acceptsImages, pdf: !!profile?.acceptsPdf };
    const entries: Pending[] = take.map((f) => ({ id: crypto.randomUUID(), name: f.name, state: "reading" }));
    setChat((s) => ({ pending: [...s.pending, ...entries] }));
    await Promise.all(take.map(async (f, i) => {
      const id = entries[i].id;
      const set = (p: Partial<Pending>) => setChat((s) => ({ pending: s.pending.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
      try { set({ state: "ready", prepared: await prepareAttachment({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), type: f.type }, caps) }); }
      catch (e) { set({ state: "error", error: e instanceof AttachmentError ? { code: e.code, detail: e.detail } : { code: "unreadable" as AttachErrorCode, detail: "" } }); }
    }));
  }, [profile]);

  const send = () => {
    if (!canSend) return;
    const files = pending.flatMap((p) => (p.prepared ? [p.prepared] : []));
    void sendChat({ projectId, ws, services, text: text.trim(), files, mentions: findMentions(text, paths), problems, missing, language });
  };
  const pick = (path: string) => {
    if (!mention) return;
    const r = applyMention(text, caret, mention.start, path);
    setChat({ draft: r.text });
    requestAnimationFrame(() => { const el = box.current; if (el) { el.focus(); el.setSelectionRange(r.caret, r.caret); setCaret(r.caret); } });
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && options.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => (i + 1) % options.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => (i - 1 + options.length) % options.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(options[index]); return; }
      if (e.key === "Escape") { e.preventDefault(); setCaret(0); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  return (
    <div className="shrink-0 border-t border-line p-2">
      {!configured && (
        <div className="mb-2 flex items-center gap-2 rounded-md border border-line bg-sunken/60 p-2 text-xs">
          <span className="min-w-0 flex-1">{t("ai.chat.noModel")}</span><Button onClick={onSettings}>{t("ai.openSettings")}</Button>
        </div>
      )}
      {debugBusy && <p className="mb-2 text-xs text-muted">{t("ai.chat.busyDebug")}</p>}
      {pending.length > 0 && (
        <ul className="mb-2 space-y-1">
          {pending.map((p) => (
            <li key={p.id} className={`flex items-start gap-1.5 rounded border px-2 py-1 text-xs ${p.state === "error" ? "border-danger/50 text-danger" : "border-line"}`}>
              {p.state === "reading" ? <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin" /> : p.state === "error" ? <AlertTriangle size={12} className="mt-0.5 shrink-0" /> : <Paperclip size={12} className="mt-0.5 shrink-0" />}
              <span className="min-w-0 flex-1 break-words">{p.state === "error" && p.error ? t(`ai.attach.${p.error.code}`, { name: p.name, detail: p.error.detail }) : p.name}</span>
              <button onClick={() => setChat((s) => ({ pending: s.pending.filter((x) => x.id !== p.id) }))} aria-label={t("ai.chat.removeFile", { name: p.name })} title={t("ai.chat.removeFile", { name: p.name })} className="shrink-0 rounded p-0.5 hover:bg-sunken"><X size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative rounded-lg border border-line bg-bg">
        {mention && options.length > 0 && (
          <ul role="listbox" className="absolute bottom-full left-0 right-0 z-20 mb-1 max-h-48 overflow-y-auto rounded-md border border-line bg-surface py-1 text-xs shadow-lg">
            {options.map((p, i) => (
              <li key={p} role="option" aria-selected={i === index}>
                <button onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setIndex(i)} className={`block w-full truncate px-3 py-1.5 text-left font-mono ${i === index ? "bg-sunken" : ""}`}>{p}</button>
              </li>
            ))}
          </ul>
        )}
        <textarea ref={box} rows={1} value={text} placeholder={t("ai.chat.placeholder")} aria-label={t("ai.chat.placeholder")}
          onChange={(e) => { setChat({ draft: e.target.value }); setCaret(e.target.selectionStart); }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)} onKeyDown={onKeyDown}
          className="chat-input block max-h-40 min-h-10 w-full resize-none bg-transparent px-3 py-2 text-sm" />
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <input ref={picker} type="file" multiple hidden onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <button onClick={() => picker.current?.click()} disabled={pending.length >= MAX_FILES} title={pending.length >= MAX_FILES ? t("ai.chat.tooMany", { max: MAX_FILES }) : t("ai.chat.attach")} aria-label={t("ai.chat.attach")} className="rounded p-1.5 text-muted hover:bg-sunken hover:text-fg disabled:opacity-40"><Paperclip size={16} /></button>
          {ai.profiles.length > 0 && (
            <select aria-label={t("ai.chat.model")} title={t("ai.chat.model")} value={ai.activeId ?? ""} onChange={(e) => setActiveProfile(e.target.value)} className="min-w-0 max-w-[9rem] truncate rounded bg-transparent px-1 py-1 text-xs text-muted hover:bg-sunken">
              {ai.profiles.map((p) => <option key={p.id} value={p.id}>{p.name || p.model}</option>)}
            </select>
          )}
          {ai.profiles.length > 0 && (
            <select aria-label={t("ai.chat.effort")} title={t("ai.chat.effortHint")} value={ai.effort} onChange={(e) => setEffort(e.target.value as Effort)} className="min-w-0 rounded bg-transparent px-1 py-1 text-xs text-muted hover:bg-sunken">
              {EFFORTS.map((v) => <option key={v} value={v}>{EFFORT_LABELS[v]}</option>)}
            </select>
          )}
          <span className="flex-1" />
          {running
            ? <button onClick={stopChat} title={t("ai.chat.stop")} aria-label={t("ai.chat.stop")} className="rounded-md border border-danger/30 bg-danger/10 text-danger hover:bg-danger/20 p-1.5"><Square size={16} /></button>
            : <button onClick={send} disabled={!canSend} title={hasError ? t("ai.chat.fixErrors") : t("ai.chat.send")} aria-label={t("ai.chat.send")} className="rounded-md bg-accent p-1.5 text-accent-fg hover:brightness-110 disabled:opacity-40"><ArrowUp size={16} /></button>}
        </div>
      </div>
      <p className="mt-1 text-[11px] text-muted">{t("ai.chat.hint")}</p>
    </div>
  );
}
