import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, File, FileCode, MoreVertical, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, FolderUp, Image as ImageIcon, Pin, Upload } from "lucide-react";
import { useI18n } from "../i18n";
import { isImageFile, type FileEntry } from "../project/fs";
import { ContextMenu, type MenuItem } from "../components/MenuBar";
import { IconBtn, PanelShell } from "./panels";

type Kind = "file" | "dir";
interface Node { name: string; path: string; kind: Kind; children: Node[] }
type Edit = { mode: "rename"; path: string; kind: Kind; value: string } | { mode: "create"; kind: Kind; parent: string; value: string };
const MOVE_TYPE = "application/x-ilovetyp-path";

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

function buildTree(files: FileEntry[], dirs: string[]): Node[] {
  const root: Node = { name: "", path: "", kind: "dir", children: [] };
  const index = new Map<string, Node>([["", root]]);
  const ensureDir = (path: string): Node => {
    const hit = index.get(path);
    if (hit) return hit;
    const n: Node = { name: base(path), path, kind: "dir", children: [] };
    index.set(path, n);
    ensureDir(parentOf(path)).children.push(n);
    return n;
  };
  dirs.forEach(ensureDir);
  files.forEach((f) => ensureDir(parentOf(f.path)).children.push({ name: base(f.path), path: f.path, kind: "file", children: [] }));
  const sort = (n: Node) => {
    n.children.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) : a.kind === "dir" ? -1 : 1));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

export interface FileTreeProps {
  files: FileEntry[]; dirs: string[]; active: string; pinned: string | null;
  onOpen: (path: string) => void;
  onCreate: (kind: Kind, path: string) => void;
  onMove: (from: string, to: string) => void;
  onDelete: (path: string, kind: Kind) => void;
  onDuplicate: (path: string) => void;
  onDownload: (path: string) => void;
  onUploadRequest: (dir: string) => void;
  onUploadFolderRequest: (dir: string) => void;
  /** Files and folders dropped on the tree; must read the drop synchronously (see readDrop). */
  onUploadDrop: (dt: DataTransfer, dir: string) => void;
  onPin: (path: string | null) => void;
  onMoveTo: (path: string) => void;
  /** Touch layout: larger rows and a visible "more" button instead of right-click and drag. */
  touch?: boolean;
}

export function FileTree(p: FileTreeProps) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<{ path: string; kind: Kind } | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; target: { path: string; kind: Kind } | null } | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const tree = useMemo(() => buildTree(p.files, p.dirs), [p.files, p.dirs]);
  const taken = useMemo(() => new Set([...p.files.map((f) => f.path), ...p.dirs]), [p.files, p.dirs]);

  type Row = { node?: Node; depth: number; creating?: Edit };
  const rows = useMemo(() => {
    const out: Row[] = [];
    const creating = edit?.mode === "create" ? edit : null;
    if (creating && creating.parent === "") out.push({ depth: 0, creating });
    const walk = (nodes: Node[], depth: number) => {
      for (const n of nodes) {
        out.push({ node: n, depth });
        if (n.kind === "dir" && !collapsed.has(n.path)) {
          if (creating && creating.parent === n.path) out.push({ depth: depth + 1, creating });
          walk(n.children, depth + 1);
        }
      }
    };
    walk(tree, 0);
    return out;
  }, [tree, collapsed, edit]);

  const targetDir = () => (selected ? (selected.kind === "dir" ? selected.path : parentOf(selected.path)) : "");

  const startCreate = (kind: Kind, parent = targetDir()) => {
    setCollapsed((c) => { const n = new Set(c); n.delete(parent); return n; });
    setError("");
    setEdit({ mode: "create", kind, parent, value: "" });
  };
  const startRename = (path: string, kind: Kind) => { setError(""); setEdit({ mode: "rename", path, kind, value: base(path) }); };

  const commit = () => {
    if (!edit) return;
    const name = edit.value.trim();
    if (!name) return setEdit(null);
    const bad = edit.mode === "rename" ? /[\\/]/.test(name) : name.startsWith("/") || /\\/.test(name);
    if (bad || name.split("/").some((s) => s === "." || s === ".." || s === "")) return setError(t("editor.tree.invalidName"));
    if (edit.mode === "rename") {
      const to = join(parentOf(edit.path), name);
      if (to === edit.path) return setEdit(null);
      if (taken.has(to)) return setError(t("editor.tree.exists", { name }));
      p.onMove(edit.path, to);
    } else {
      const to = join(edit.parent, name);
      if (taken.has(to)) return setError(t("editor.tree.exists", { name }));
      p.onCreate(edit.kind, to);
    }
    setEdit(null);
  };

  const visiblePaths = rows.filter((r) => r.node).map((r) => r.node!);
  const onKey = (e: KeyboardEvent) => {
    if (edit) return;
    const i = selected ? visiblePaths.findIndex((n) => n.path === selected.path) : -1;
    const pick = (n?: Node) => n && setSelected({ path: n.path, kind: n.kind });
    if (e.key === "ArrowDown") { e.preventDefault(); pick(visiblePaths[Math.min(i + 1, visiblePaths.length - 1)]); }
    else if (e.key === "ArrowUp") { e.preventDefault(); pick(visiblePaths[Math.max(i - 1, 0)]); }
    else if (e.key === "ArrowRight" && selected?.kind === "dir") setCollapsed((c) => { const n = new Set(c); n.delete(selected.path); return n; });
    else if (e.key === "ArrowLeft" && selected?.kind === "dir") setCollapsed((c) => new Set(c).add(selected.path));
    else if (e.key === "Enter" && selected) { selected.kind === "file" ? p.onOpen(selected.path) : setCollapsed((c) => { const n = new Set(c); n.has(selected.path) ? n.delete(selected.path) : n.add(selected.path); return n; }); }
    else if (e.key === "F2" && selected) startRename(selected.path, selected.kind);
    else if (e.key === "Delete" && selected) p.onDelete(selected.path, selected.kind);
  };

  /* ---- drag and drop ---- */
  const allow = (e: DragEvent, dir: string) => {
    if (!(e.dataTransfer.types.includes(MOVE_TYPE) || e.dataTransfer.types.includes("Files"))) return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes("Files") ? "copy" : "move";
    setDragOver(dir);
  };
  const drop = (e: DragEvent, dir: string) => {
    e.preventDefault(); e.stopPropagation(); setDragOver(null);
    if (e.dataTransfer.types.includes("Files")) return p.onUploadDrop(e.dataTransfer, dir);
    const from = e.dataTransfer.getData(MOVE_TYPE);
    if (!from || parentOf(from) === dir) return;
    p.onMove(from, join(dir, base(from)));
  };

  /* ---- context menu ---- */
  const menuItems = (target: { path: string; kind: Kind } | null): MenuItem[] => {
    const dir = target ? (target.kind === "dir" ? target.path : parentOf(target.path)) : "";
    const create: MenuItem[] = [
      { label: t("editor.tree.newFile"), onClick: () => startCreate("file", dir) },
      { label: t("editor.tree.newFolder"), onClick: () => startCreate("dir", dir) },
      { label: t("editor.file.upload"), onClick: () => p.onUploadRequest(dir) },
      { label: t("editor.file.uploadFolder"), onClick: () => p.onUploadFolderRequest(dir) },
    ];
    if (!target) return create;
    const t0 = target;
    const common: MenuItem[] = [
      { label: t("common.rename"), shortcut: "F2", onClick: () => startRename(t0.path, t0.kind) },
      { label: t("editor.tree.moveTo"), onClick: () => p.onMoveTo(t0.path) },
      { label: t("editor.tree.duplicate"), disabled: t0.kind === "dir", onClick: () => p.onDuplicate(t0.path) },
      { label: t("editor.tree.copyPath"), onClick: () => void navigator.clipboard?.writeText(t0.path) },
      { label: t("common.delete"), shortcut: "Del", onClick: () => p.onDelete(t0.path, t0.kind) },
    ];
    if (t0.kind === "dir") return [...create, "sep", ...common];
    const typ = t0.path.endsWith(".typ");
    return [
      { label: t("editor.tree.open"), onClick: () => p.onOpen(t0.path) },
      ...(typ ? [p.pinned === t0.path
        ? { label: t("editor.tree.unpin"), onClick: () => p.onPin(null) }
        : { label: t("editor.tree.pin"), onClick: () => p.onPin(t0.path) }] as MenuItem[] : []),
      { label: t("editor.tree.download"), onClick: () => p.onDownload(t0.path) },
      "sep", ...common, "sep", ...create,
    ];
  };

  const input = (e: Edit, depth: number) => (
    <div key="edit" style={{ paddingLeft: 8 + depth * 14 + 20 }} className="pr-2">
      <input
        autoFocus
        aria-label={e.mode === "rename" ? t("common.rename") : e.kind === "file" ? t("editor.tree.newFile") : t("editor.tree.newFolder")}
        value={e.value}
        onFocus={(ev) => { const el = ev.currentTarget, dot = e.value.lastIndexOf("."); el.setSelectionRange(0, e.mode === "rename" && dot > 0 ? dot : e.value.length); }}
        onChange={(ev) => { setEdit({ ...e, value: ev.target.value }); setError(""); }}
        onKeyDown={(ev) => { ev.stopPropagation(); if (ev.key === "Enter") commit(); else if (ev.key === "Escape") { setEdit(null); setError(""); } }}
        onBlur={() => (error ? setEdit(null) : commit())}
        className={`my-0.5 w-full rounded border bg-bg px-1.5 py-1 text-sm ${error ? "border-danger" : "border-accent"}`}
      />
      {error && <p role="alert" className="pb-1 text-xs text-danger">{error}</p>}
    </div>
  );

  return (
    <PanelShell
      title={t("editor.panels.files")}
      // The whole panel is the drop zone for the root folder, the title bar and the empty space under the list included;
      // rows and folders handle (and stop) their own events first. `data-file-tree` tells the page it need not handle them.
      rootProps={{ "data-file-tree": "", onDragOver: (e) => allow(e, ""), onDragLeave: () => setDragOver(null), onDrop: (e) => drop(e, "") }}
      bodyClass={dragOver === "" ? "bg-accent/10" : ""}
      actions={<>
      <IconBtn label={t("editor.tree.newFile")} onClick={() => startCreate("file")}><FilePlus2 size={16} /></IconBtn>
      <IconBtn label={t("editor.tree.newFolder")} onClick={() => startCreate("dir")}><FolderPlus size={16} /></IconBtn>
      <IconBtn label={t("editor.file.upload")} onClick={() => p.onUploadRequest(targetDir())}><Upload size={16} /></IconBtn>
      <IconBtn label={t("editor.file.uploadFolder")} onClick={() => p.onUploadFolderRequest(targetDir())}><FolderUp size={16} /></IconBtn>
      <IconBtn label={t("editor.tree.collapseAll")} onClick={() => setCollapsed(new Set(p.dirs))}><ChevronsDownUp size={16} /></IconBtn>
    </>}>
      <div
        ref={root} role="tree" tabIndex={0} aria-label={t("editor.panels.files")} onKeyDown={onKey}
        onClick={(e) => { if (e.target === e.currentTarget) setSelected(null); }}
        onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, target: null }); }}
        onDragOver={(e) => allow(e, "")} onDragLeave={() => setDragOver(null)} onDrop={(e) => drop(e, "")}
        className={`min-h-full py-1 outline-none ${dragOver === "" ? "bg-accent/10" : ""}`}
      >
        {rows.map((r, i) => {
          if (r.creating) return input(r.creating, r.depth);
          const n = r.node!;
          const isSel = selected?.path === n.path;
          const isEditing = edit?.mode === "rename" && edit.path === n.path;
          const open = n.kind === "dir" && !collapsed.has(n.path);
          const Icon = n.kind === "dir" ? (open ? FolderOpen : Folder) : isImageFile(n.path) ? ImageIcon : /\.(typ|md|markdown|pdf)$/i.test(n.path) ? FileText : /\.(json5?|jsonc|xml|html?|css|scss|js|mjs|ts|tsx|jsx|ya?ml|toml)$/i.test(n.path) ? FileCode : File;
          const dropDir = n.kind === "dir" ? n.path : parentOf(n.path);
          if (isEditing) return <div key={n.path}>{input(edit!, r.depth - 0)}</div>;
          return (
            <div
              key={`${n.path}:${i}`} role="treeitem" aria-selected={isSel} aria-expanded={n.kind === "dir" ? open : undefined}
              draggable onDragStart={(e) => { e.dataTransfer.setData(MOVE_TYPE, n.path); e.dataTransfer.effectAllowed = "move"; }}
              onDragOver={(e) => allow(e, dropDir)} onDrop={(e) => drop(e, dropDir)}
              onClick={() => {
                setSelected({ path: n.path, kind: n.kind }); root.current?.focus();
                if (n.kind === "file") p.onOpen(n.path);
                else setCollapsed((c) => { const s = new Set(c); s.has(n.path) ? s.delete(n.path) : s.add(n.path); return s; });
              }}
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setSelected({ path: n.path, kind: n.kind }); setMenu({ x: e.clientX, y: e.clientY, target: { path: n.path, kind: n.kind } }); }}
              style={{ paddingLeft: 8 + r.depth * 14 }}
              className={`flex cursor-pointer items-center gap-1.5 pr-1 text-sm ${p.touch ? "py-2" : "py-1 pr-2"} ${dragOver === n.path ? "bg-accent/20" : isSel ? "bg-sunken" : "hover:bg-sunken/70"}`}
            >
              <span className="flex w-4 shrink-0 justify-center text-muted">{n.kind === "dir" && (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}</span>
              <Icon size={15} className={n.kind === "dir" ? "shrink-0 text-accent" : "shrink-0 text-muted"} />
              <span className={`min-w-0 flex-1 truncate ${p.active === n.path ? "font-semibold text-accent" : ""}`}>{n.name}</span>
              {p.pinned === n.path && <Pin size={13} className="shrink-0 text-accent" aria-label={t("editor.tree.pinned")} />}
              {p.touch && (
                <button aria-label={t("editor.tree.more", { name: n.name })}
                  onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setSelected({ path: n.path, kind: n.kind }); setMenu({ x: r.right - 180, y: r.bottom, target: { path: n.path, kind: n.kind } }); }}
                  className="shrink-0 rounded p-1.5 text-muted"><MoreVertical size={16} /></button>
              )}
            </div>
          );
        })}
        {rows.length === 0 && <p className="p-3 text-sm text-muted">{t("editor.tree.empty")}</p>}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.target)} onClose={() => setMenu(null)} />}
    </PanelShell>
  );
}
