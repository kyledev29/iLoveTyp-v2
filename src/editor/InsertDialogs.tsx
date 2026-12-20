import { useEffect, useMemo, useState } from "react";
import { ImageIcon, Upload } from "lucide-react";
import { useI18n } from "../i18n";
import type { FileData } from "../compiler/protocol";
import type { FileEntry } from "../project/fs";
import { Dialog } from "../components/Dialog";
import { Button, Segmented } from "../components/ui";
import type { FmtLang } from "./format";
import { normalizeUrl, type ImageOpts } from "./insert";
import { SYMBOL_GROUPS, searchSymbols, type Sym } from "./symbols";

const field = "w-full rounded-md border border-line bg-bg px-3 py-2 text-sm";
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/* ------------------------------------------------------------------ image */

export type ImageTab = "upload" | "files" | "url";
export type ImageSource = { path: string } | { url: string };

interface ImageDialogProps {
  lang: FmtLang;
  /** Every image file of the project. */
  images: FileEntry[];
  getData: (path: string) => FileData | undefined;
  tab: ImageTab;
  onUpload: () => void;
  onInsert: (src: ImageSource, opts: ImageOpts) => void;
  /** Downloads the address into the project and resolves to the stored path. */
  onFetch: (url: string) => Promise<string>;
  onClose: () => void;
}

const WIDTHS = ["", "25%", "50%", "75%", "100%"];

export function ImageDialog({ lang, images, getData, tab: initial, onUpload, onInsert, onFetch, onClose }: ImageDialogProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ImageTab>(initial);
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState("");
  const [url, setUrl] = useState("");
  const [save, setSave] = useState(true);
  const [width, setWidth] = useState("");
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const shown = useMemo(() => images.filter((f) => f.path.toLowerCase().includes(filter.trim().toLowerCase())), [images, filter]);
  // Thumbnails: SVGs are held as text by the editor, everything else as bytes. The object URLs are released when the list changes.
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const m = new Map<string, string>();
    if (tab === "files") {
      for (const f of shown) {
        const d = getData(f.path);
        if (d !== undefined) m.set(f.path, URL.createObjectURL(new Blob([d as BlobPart], { type: /\.svg$/i.test(f.path) ? "image/svg+xml" : undefined })));
      }
    }
    setThumbs(m);
    return () => m.forEach((u) => URL.revokeObjectURL(u));
  }, [shown, tab, getData]);

  const opts: ImageOpts = { width, caption };
  const target = normalizeUrl(url);
  const urlOk = /^https?:\/\/\S+$/i.test(target);
  // Typst cannot load an address, so for it the picture is always copied into the project first.
  const mustSave = lang === "typst";
  const ready = tab === "files" ? !!picked : tab === "url" ? urlOk : false;

  const submit = async () => {
    if (!ready || busy) return;
    if (tab === "files") { onInsert({ path: picked }, opts); onClose(); return; }
    if (!mustSave && !save) { onInsert({ url: target }, opts); onClose(); return; }
    setBusy(true); setError("");
    try { onInsert({ path: await onFetch(target) }, opts); onClose(); }
    catch (e) { setError(t("editor.insert.fetchFailed", { message: e instanceof Error ? e.message : String(e) })); setBusy(false); }
  };

  return (
    <Dialog wide title={t("editor.insert.imageTitle")} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>{tab !== "upload" && <Button variant="primary" disabled={!ready || busy} onClick={() => void submit()}>{busy ? t("editor.insert.downloading") : t("editor.insert.insert")}</Button>}</>}>
      <div className="space-y-4">
        <Segmented<ImageTab> label={t("editor.insert.image")} value={tab} onChange={(v) => { setTab(v); setError(""); }}
          options={[{ value: "upload", label: t("editor.insert.tabUpload") }, { value: "files", label: t("editor.insert.tabFiles") }, { value: "url", label: t("editor.insert.tabUrl") }]} />

        {tab === "upload" && (
          <div className="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed border-line px-4 py-10 text-center">
            <Upload size={28} className="text-muted" />
            <p className="max-w-xs text-sm text-muted">{t("editor.insert.uploadHint")}</p>
            <Button variant="primary" onClick={() => { onUpload(); onClose(); }}>{t("editor.insert.chooseImages")}</Button>
          </div>
        )}

        {tab === "files" && (
          <div className="space-y-3">
            <input aria-label={t("editor.insert.filesFilter")} placeholder={t("editor.insert.filesFilter")} value={filter} onChange={(e) => setFilter(e.target.value)} className={field} />
            {shown.length === 0 ? (
              <p className="rounded-md border border-line bg-sunken p-4 text-center text-sm text-muted">{images.length ? t("editor.insert.filesNoMatch") : t("editor.insert.filesEmpty")}</p>
            ) : (
              <ul className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4" role="listbox" aria-label={t("editor.insert.tabFiles")}>
                {shown.map((f) => (
                  <li key={f.path} role="option" aria-selected={picked === f.path}>
                    <button type="button" title={f.path} onClick={() => setPicked(f.path)} onDoubleClick={() => { onInsert({ path: f.path }, opts); onClose(); }}
                      className={`flex w-full flex-col overflow-hidden rounded-md border text-left ${picked === f.path ? "border-accent ring-2 ring-accent" : "border-line hover:border-muted"}`}>
                      <span className="flex aspect-square items-center justify-center bg-sunken">
                        {thumbs.get(f.path) ? <img src={thumbs.get(f.path)} alt="" className="max-h-full max-w-full object-contain" /> : <ImageIcon size={22} className="text-muted" />}
                      </span>
                      <span className="truncate px-1.5 py-1 text-xs">{base(f.path)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === "url" && (
          <div className="space-y-3">
            <label className="block text-sm font-medium">{t("editor.insert.urlLabel")}
              <input autoFocus value={url} onChange={(e) => { setUrl(e.target.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } }}
                placeholder="https://example.com/picture.png" inputMode="url" className={`${field} mt-1 font-normal`} />
            </label>
            {mustSave
              ? <p className="text-xs text-muted">{t("editor.insert.urlTypstNote")}</p>
              : <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} className="size-4 accent-[var(--accent)]" />{t("editor.insert.urlSave")}</label>}
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          </div>
        )}

        {tab !== "upload" && (
          <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_9rem]">
            <label className="block text-sm font-medium">{t("editor.insert.caption")}
              <input value={caption} onChange={(e) => setCaption(e.target.value)} className={`${field} mt-1 font-normal`} />
            </label>
            <label className="block text-sm font-medium">{t("editor.insert.width")}
              <select value={width} onChange={(e) => setWidth(e.target.value)} className={`${field} mt-1 font-normal`}>
                {WIDTHS.map((w) => <option key={w} value={w}>{w || t("editor.insert.widthAuto")}</option>)}
              </select>
            </label>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ link */

export type LinkTarget = { url: string } | { path: string };

export function LinkDialog({ selected, files, onInsert, onClose }: { selected: string; files: FileEntry[]; onInsert: (target: LinkTarget, text: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"url" | "file">("url");
  const [text, setText] = useState(selected.replace(/\s+/g, " ").trim());
  const [url, setUrl] = useState("");
  const [file, setFile] = useState("");
  const target = normalizeUrl(url);
  const ready = mode === "url" ? !!target : !!file;
  const go = () => {
    if (!ready) return;
    onInsert(mode === "url" ? { url: target } : { path: file }, text.trim() || (mode === "file" ? base(file) : target));
    onClose();
  };
  return (
    <Dialog title={t("editor.insert.linkTitle")} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!ready} onClick={go}>{t("editor.insert.insert")}</Button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <label className="block text-sm font-medium">{t("editor.insert.linkText")}
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("editor.insert.linkTextHint")} className={`${field} mt-1 font-normal`} />
        </label>
        <Segmented<"url" | "file"> label={t("editor.insert.linkTarget")} value={mode} onChange={setMode}
          options={[{ value: "url", label: t("editor.insert.linkUrl") }, { value: "file", label: t("editor.insert.linkFile") }]} />
        {mode === "url" ? (
          <input autoFocus aria-label={t("editor.insert.linkUrl")} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" inputMode="url" className={field} />
        ) : files.length ? (
          <select aria-label={t("editor.insert.linkFile")} value={file} onChange={(e) => setFile(e.target.value)} className={field}>
            <option value="">{t("editor.insert.linkPickFile")}</option>
            {files.map((f) => <option key={f.path} value={f.path}>{f.path}</option>)}
          </select>
        ) : <p className="text-sm text-muted">{t("editor.insert.linkNoFiles")}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ symbols */

const RECENT_KEY = "ilovetyp.symbols.recent";
const loadRecent = (): Sym[] => { try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => x && typeof x.c === "string" && typeof x.name === "string").slice(0, 24) : []; } catch { return []; } };

export function SymbolsDialog({ onInsert, onClose }: { onInsert: (c: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [group, setGroup] = useState<string>(SYMBOL_GROUPS[0].id);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<Sym[]>(loadRecent);
  const [last, setLast] = useState("");

  const searching = query.trim() !== "";
  const list = searching ? searchSymbols(query) : group === "recent" ? recent : SYMBOL_GROUPS.find((g) => g.id === group)?.symbols ?? [];
  const pick = (x: Sym) => {
    onInsert(x.c);
    setLast(x.c);
    const next = [x, ...recent.filter((r) => r.c !== x.c)].slice(0, 24);
    setRecent(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const tabs = [...(recent.length ? [{ id: "recent", label: t("editor.insert.symRecent") }] : []), ...SYMBOL_GROUPS.map((g) => ({ id: g.id, label: t(`editor.insert.sym.${g.id}`) }))];

  return (
    <Dialog wide title={t("editor.insert.symbolsTitle")} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t("common.close")}</Button>}>
      <div className="space-y-3">
        <input autoFocus aria-label={t("editor.insert.symSearch")} placeholder={t("editor.insert.symSearch")} value={query} onChange={(e) => setQuery(e.target.value)} className={field} />
        {!searching && (
          <div role="tablist" className="flex gap-1 overflow-x-auto pb-1">
            {tabs.map((x) => (
              <button key={x.id} role="tab" aria-selected={group === x.id} onClick={() => setGroup(x.id)}
                className={`shrink-0 rounded-md px-3 py-1.5 text-sm ${group === x.id ? "bg-sunken font-medium text-accent" : "text-muted hover:bg-sunken hover:text-fg"}`}>{x.label}</button>
            ))}
          </div>
        )}
        {list.length ? (
          <div className="grid max-h-60 grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1 overflow-y-auto pr-1">
            {list.map((x) => (
              <button key={x.c + x.name} type="button" title={x.name} aria-label={x.name} onClick={() => pick(x)}
                className="flex aspect-square items-center justify-center rounded-md border border-line text-lg hover:border-accent hover:bg-sunken">{x.c}</button>
            ))}
          </div>
        ) : <p className="rounded-md border border-line bg-sunken p-4 text-center text-sm text-muted">{t("editor.insert.symNone")}</p>}
        <p className="min-h-5 text-xs text-muted" aria-live="polite">{last ? t("editor.insert.symInserted", { symbol: last }) : t("editor.insert.symHint")}</p>
      </div>
    </Dialog>
  );
}
