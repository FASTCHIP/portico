import {t as trUi} from "../uiLang";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../store";
import { ROOT, baseName, buildTree, filterTree, flattenTree, folderKey, folderPaths, indexTree, isWithin, joinPath, parentPath, selectedSessionIds, sessionKey, validName, type TreeNode } from "../sessionTreeModel";
import TreeIcon from "./TreeIcon";
import "./SessionTree.css";

const EXPANSION_KEY = "portico.tree.expanded";
const DND_TYPE = "application/x-portico-tree";
function readExpansion(): Record<string, boolean> {
  try { const value = JSON.parse(localStorage.getItem(EXPANSION_KEY) || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; } catch { return {}; }
}
const rowId = (key: string) => `session-tree-${encodeURIComponent(key)}`;
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
type Menu = { x: number; y: number; node: TreeNode };
type Dialog = { kind: "folder"; parent: string } | { kind: "delete"; keys: string[]; count: number; names: string };

function Highlight({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()) : -1;
  return at < 0 ? <>{text}</> : <>{text.slice(0, at)}<mark>{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</>;
}

export default function SessionTree() {
  const { sessions, extraFolders } = useStore();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(readExpansion);
  const [selected, setSelected] = useState<string[]>([ROOT]);
  const [focused, setFocused] = useState(ROOT);
  const anchor = useRef(ROOT);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [folderName, setFolderName] = useState("");
  const [error, setError] = useState("");
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const dragKeys = useRef<string[]>([]);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typeAhead = useRef({ text: "", time: 0 });
  const root = useMemo(() => buildTree({ sessions, extraFolders }), [sessions, extraFolders]);
  const index = useMemo(() => indexTree(root), [root]);
  const filtering = !!query.trim();
  const filtered = useMemo(() => filterTree(root, query), [root, query]);
  const rows = useMemo(() => flattenTree(filtered, expanded, filtering), [filtered, expanded, filtering]);
  const shownKeys = useMemo(() => new Set(rows.map(r => r.node.key)), [rows]);
  const activeKey = shownKeys.has(focused) ? focused : ROOT;
  const visibleSelection = selected.filter(key => shownKeys.has(key));
  const active = index.get(activeKey) || root;
  const isOpen = (node: TreeNode) => filtering || (expanded[node.key] ?? node.kind === "root");

  useEffect(() => { localStorage.setItem(EXPANSION_KEY, JSON.stringify(expanded)); }, [expanded]);
  useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); }, []);
  useEffect(() => {
    if (document.activeElement === treeRef.current) document.getElementById(rowId(activeKey))?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeKey]);
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const el = menuRef.current; const rect = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(menu.x, window.innerWidth - rect.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(menu.y, window.innerHeight - rect.height - 4))}px`;
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [menu]);
  const focusTree = () => requestAnimationFrame(() => { if (!document.querySelector(".tree-rename, .modal-backdrop")) treeRef.current?.focus(); });
  const choose = (node: TreeNode, mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => {
    const ctrl = mods.ctrlKey || mods.metaKey;
    setFocused(node.key);
    if (mods.shiftKey) {
      const a = index.get(anchor.current);
      if (a?.parent === node.parent) {
        const siblings = rows.filter(r => r.node.parent === node.parent).map(r => r.node.key);
        const start = siblings.indexOf(anchor.current), end = siblings.indexOf(node.key);
        if (start >= 0) { const range = siblings.slice(Math.min(start, end), Math.max(start, end) + 1); setSelected(ctrl ? [...new Set([...selected.filter(k => index.get(k)?.parent === node.parent), ...range])] : range); return; }
      }
    }
    anchor.current = node.key;
    setSelected(ctrl ? selected.every(k => index.get(k)?.parent === node.parent) ? selected.includes(node.key) ? selected.filter(k => k !== node.key) : [...selected, node.key] : [node.key] : [node.key]);
  };
  const toggle = (node: TreeNode) => {
    if (node.kind === "session" || filtering) return;
    const open = isOpen(node);
    if (open) { setSelected([node.key]); setFocused(node.key); anchor.current = node.key; }
    setExpanded(e => ({ ...e, [node.key]: !open }));
  };
  const expandParents = (path: string) => setExpanded(e => {
    const next: Record<string, boolean> = { ...e, [ROOT]: true }; const parts = path.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) next[folderKey(parts.slice(0, i).join("/"))] = true;
    return next;
  });
  const remapExpansion = (from: string, to: string) => setExpanded(e => Object.fromEntries(Object.entries(e).map(([key, value]) => key.startsWith("folder:") && isWithin(key.slice(7), from) ? [folderKey(to + key.slice(7 + from.length)), value] : [key, value])));
  const allExpanded = (open: boolean, node = root) => {
    const sub = indexTree(node);
    setExpanded(e => ({ ...e, ...Object.fromEntries([...sub.values()].filter(n => n.kind !== "session").map(n => [n.key, open])) }));
    if (!open) { setFocused(node.key); setSelected([node.key]); }
  };
  const execute = (keys: string[]) => {
    keys.forEach(key => { const s = index.get(key)?.session; if (s) useStore.getState().connectSession(s); });
  };
  const startRename = (node: TreeNode) => {
    if (node.kind === "root") return;
    setError(""); setFocused(node.key); setSelected([node.key]); setEditing({ key: node.key, value: node.name });
  };
  const finishRename = () => {
    if (!editing) return;
    try {
      const node = index.get(editing.key)!; const name = validName(editing.value);
      useStore.getState().renameTree(editing.key, name);
      if (node.kind === "folder") {
        const to = joinPath(parentPath(node.path), name); remapExpansion(node.path, to);
        setSelected([folderKey(to)]); setFocused(folderKey(to)); anchor.current = folderKey(to);
      }
      setEditing(null); setError(""); focusTree();
    } catch (e) { setError(errorText(e)); }
  };
  const askDelete = (keys: string[]) => {
    const safeKeys = keys.filter(k => k !== ROOT && index.has(k)); if (!safeKeys.length) return;
    setError(""); setDialog({ kind: "delete", keys: safeKeys, count: selectedSessionIds({ sessions, extraFolders }, safeKeys).size,
      names: safeKeys.map(k => index.get(k)!.name).join(", ") });
  };
  const newFolder = (parent: string) => { setError(""); setFolderName("New folder"); setDialog({ kind: "folder", parent }); };
  const duplicate = async (keys: string[]) => {
    const created = await useStore.getState().duplicateTree(keys);
    if (created.length) { setSelected(created); setFocused(created[0]); anchor.current = created[0]; }
  };
  const openMenu = (node: TreeNode, x: number, y: number) => {
    setEditing(null); setError("");
    if (!selected.includes(node.key)) choose(node);
    setFocused(node.key); setMenu({ node, x, y });
  };
  const onContext = (e: MouseEvent, node: TreeNode) => { e.preventDefault(); e.stopPropagation(); openMenu(node, e.clientX, e.clientY); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || e.target !== treeRef.current) return;
    const pos = rows.findIndex(r => r.node.key === activeKey);
    let next: TreeNode | undefined;
    if (e.key === "ArrowDown") next = rows[Math.min(rows.length - 1, pos + 1)]?.node;
    else if (e.key === "ArrowUp") next = rows[Math.max(0, pos - 1)]?.node;
    else if (e.key === "Home") next = rows[0]?.node;
    else if (e.key === "End") next = rows.at(-1)?.node;
    else if (e.key === "ArrowRight") {
      if (active.kind !== "session") { if (!isOpen(active)) toggle(active); else next = rows[pos + 1]?.node.parent === active.key ? rows[pos + 1].node : undefined; }
    } else if (e.key === "ArrowLeft") {
      if (active.kind !== "session" && isOpen(active) && !filtering) toggle(active); else if (active.parent) next = index.get(active.parent);
    } else if (e.key === "Enter") { if (active.kind === "session") execute(visibleSelection.includes(activeKey) ? visibleSelection : [activeKey]); else toggle(active); }
    else if (e.key === " ") choose(active, e);
    else if (e.key === "F2") startRename(active);
    else if (e.key === "Delete") askDelete(visibleSelection);
    else if (e.key === "ContextMenu" || e.key === "F10" && e.shiftKey) {
      const rect = document.getElementById(rowId(activeKey))!.getBoundingClientRect(); openMenu(active, rect.left + 50, rect.bottom);
    } else if (e.key === "Escape") { setQuery(""); setError(""); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") setSelected(rows.filter(r => r.node.parent === active.parent).map(r => r.node.key));
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") searchRef.current?.focus();
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now(); const prev = typeAhead.current;
      const text = (now - prev.time < 800 ? prev.text : "") + e.key.toLocaleLowerCase(); typeAhead.current = { text, time: now };
      const ordered = [...rows.slice(pos + 1), ...rows.slice(0, pos + 1)];
      next = ordered.find(r => r.node.name.toLocaleLowerCase().startsWith(text))?.node;
    } else return;
    e.preventDefault(); e.stopPropagation();
    if (next) { if ((e.ctrlKey || e.metaKey) && !e.shiftKey) setFocused(next.key); else choose(next, { shiftKey: e.shiftKey }); }
  };
  const stopHover = () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); hoverTimer.current = null; };
  const dragOver = (e: DragEvent, node: TreeNode) => {
    if (!e.dataTransfer.types.includes(DND_TYPE)) return;
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move";
    const key = node.kind === "session" ? node.parent! : node.key;
    if (dropTarget !== key) {
      stopHover(); setDropTarget(key);
      const folder = index.get(key)!;
      if (!isOpen(folder)) hoverTimer.current = setTimeout(() => setExpanded(ex => ({ ...ex, [key]: true })), 600);
    }
  };
  const drop = (e: DragEvent, node: TreeNode) => {
    e.preventDefault(); e.stopPropagation(); stopHover(); setDropTarget(null);
    try {
      const keys: unknown = JSON.parse(e.dataTransfer.getData(DND_TYPE));
      if (!Array.isArray(keys) || !keys.every(k => typeof k === "string")) return;
      const destination = node.path;
      useStore.getState().moveTree(keys, destination);
      const moved = keys.map(key => {
        const old = index.get(key);
        if (old?.kind === "folder") { const to = joinPath(destination, old.name); remapExpansion(old.path, to); return folderKey(to); }
        return key;
      });
      expandParents(destination); setSelected(moved); if (moved[0]) setFocused(moved[0]); setError("");
    } catch (e) { setError(errorText(e)); }
    dragKeys.current = [];
  };
  const menuKeys = menu ? selected.includes(menu.node.key) ? visibleSelection : [menu.node.key] : [];
  const single = menuKeys.length === 1;
  const menuAction = (fn: () => void) => { setMenu(null); fn(); focusTree(); };
  const closeDialog = () => { setDialog(null); setError(""); focusTree(); };

  return <div className="sessions-pane">
    <div className="session-filterbar">
      <label className="session-filter"><TreeIcon kind="search" /><input ref={searchRef} aria-label={trUi("Filter sessions")} placeholder={trUi("Filter sessions…")} value={query}
        onChange={e => { setQuery(e.target.value); setError(""); }} onKeyDown={e => {
          if (e.key === "Escape") { setQuery(""); focusTree(); e.stopPropagation(); }
          if (e.key === "ArrowDown") { choose(rows.find(r => r.node.kind !== "root")?.node || root); focusTree(); e.preventDefault(); }
        }} />{query && <button type="button" aria-label={trUi("Clear filter")} onClick={() => { setQuery(""); searchRef.current?.focus(); }}>×</button>}</label>
      <button className="tree-tool" title={trUi("Expand all folders")} aria-label={trUi("Expand all folders")} onClick={() => allExpanded(true)}><TreeIcon kind="expand" /></button>
      <button className="tree-tool" title={trUi("Collapse all folders")} aria-label={trUi("Collapse all folders")} onClick={() => { allExpanded(false); setExpanded(e => ({ ...e, [ROOT]: true })); }}><TreeIcon kind="collapse" /></button>
      <button className="tree-tool" title={trUi("Session actions")} aria-label={trUi("Session actions")} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); openMenu(active, r.left, r.bottom); }}><TreeIcon kind="menu" /></button>
    </div>
    <div className="session-tree-scroll" onContextMenu={e => onContext(e, root)} onDragOver={e => dragOver(e, root)} onDrop={e => drop(e, root)}>
      <div ref={treeRef} className="connections-tree" role="tree" aria-label={trUi("Saved sessions")} aria-multiselectable="true" aria-activedescendant={rowId(activeKey)} tabIndex={0} onKeyDown={onKey}>
        {rows.map(({ node, depth, pos, size }) => <div id={rowId(node.key)} key={node.key} role="treeitem" aria-label={node.name}
          aria-level={depth + 1} aria-setsize={size} aria-posinset={pos} aria-selected={visibleSelection.includes(node.key)}
          aria-expanded={node.kind === "session" ? undefined : isOpen(node)}
          data-node-key={node.key} data-kind={node.kind}
          className={`connection-row ${visibleSelection.includes(node.key) ? "selected" : ""} ${activeKey === node.key ? "focused" : ""} ${dropTarget === node.key ? "drop-target" : ""}`}
          style={{ paddingLeft: 4 + depth * 26 }} draggable={node.kind !== "root" && !editing}
          title={node.session ? `${node.session.protocol.toUpperCase()} · ${node.session.cfg.username ? node.session.cfg.username + "@" : ""}${node.session.cfg.host}:${node.session.cfg.port}` : node.path || "User sessions"}
          onClick={e => { if (!editing) { choose(node, e); treeRef.current?.focus(); } }}
          onDoubleClick={e => { if (!editing && !e.ctrlKey && !e.shiftKey && !e.metaKey) { e.stopPropagation(); if (node.session) execute([node.key]); else toggle(node); } }}
          onContextMenu={e => onContext(e, node)}
          onDragStart={e => {
            const keys = visibleSelection.includes(node.key) ? visibleSelection : [node.key];
            dragKeys.current = keys; if (!selected.includes(node.key)) choose(node);
            e.dataTransfer.setData(DND_TYPE, JSON.stringify(keys)); e.dataTransfer.effectAllowed = "move"; setMenu(null);
          }}
          onDragOver={e => dragOver(e, node)} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { stopHover(); setDropTarget(null); } }}
          onDrop={e => drop(e, node)} onDragEnd={() => { stopHover(); setDropTarget(null); dragKeys.current = []; }}>
          <span className="tree-expander-slot">{node.kind !== "session" && <button type="button" tabIndex={-1} className="tree-expander" aria-label={`${isOpen(node) ? trUi("Collapse") : trUi("Expand")} ${node.name}`}
            onClick={e => { e.stopPropagation(); toggle(node); treeRef.current?.focus(); }} onDoubleClick={e => e.stopPropagation()}>{isOpen(node) ? "−" : "+"}</button>}</span>
          <TreeIcon kind={node.session?.protocol || node.kind as "root" | "folder"} open={isOpen(node)} />
          {editing?.key === node.key ? <input className="tree-rename" aria-label={trUi("Rename item")} autoFocus value={editing.value} onFocus={e => e.target.select()}
            onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onChange={e => setEditing({ ...editing, value: e.target.value })}
            onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); finishRename(); } if (e.key === "Escape") { setEditing(null); setError(""); focusTree(); } }}
            onBlur={() => { if (!error) finishRename(); }} />
            : <span className="connection-label"><Highlight text={node.name} query={query.trim()} /></span>}
        </div>)}
      </div>
      {filtering && rows.length === 1 && <div className="tree-no-results">{trUi("No matching sessions")}</div>}
      {!filtering && !sessions.length && !extraFolders.length && <div className="tree-no-results">{trUi("Right-click to create or import sessions.")}</div>}
    </div>
    {error && !dialog && <div role="alert" className="tree-error">{error}<button aria-label={trUi("Dismiss error")} onClick={() => setError("")}>×</button></div>}
    <div className="tree-status">{filtering ? `${rows.filter(r => r.node.kind === "session").length} / ${sessions.length} sessions` : `${sessions.length} sessions`}{visibleSelection.length > 1 ? ` · ${visibleSelection.length} selected` : ""}</div>
    {menu && createPortal(<div className="tree-menu-shield" onPointerDown={() => { setMenu(null); focusTree(); }} onContextMenu={e => { e.preventDefault(); setMenu(null); }}>
      <div ref={menuRef} className="tree-context-menu" role="menu" aria-label={trUi("Session actions")} style={{ left: menu.x, top: menu.y }} onPointerDown={e => e.stopPropagation()} onKeyDown={e => {
        const buttons = [...menuRef.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); buttons[(at + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus(); }
        if (e.key === "Home" || e.key === "End") { e.preventDefault(); (e.key === "Home" ? buttons[0] : buttons.at(-1))?.focus(); }
        if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); setMenu(null); focusTree(); }
        e.stopPropagation();
      }}>
        <button role="menuitem" disabled={!menuKeys.some(k => index.get(k)?.session)} onClick={() => menuAction(() => execute(menuKeys))}><b>{trUi("Execute")}</b><kbd>Enter</kbd></button>
        <div role="separator" />
        <button role="menuitem" onClick={() => menuAction(() => useStore.getState().newSessionInFolder(menu.node.path))}>{trUi("New session")}</button>
        <button role="menuitem" onClick={() => menuAction(() => newFolder(menu.node.path))}>{trUi("New folder")}</button>
        <button role="menuitem" disabled={!single || menu.node.kind === "root"} onClick={() => menuAction(() => startRename(menu.node))}>Rename<kbd>F2</kbd></button>
        <button role="menuitem" disabled={!single || !menu.node.session} onClick={() => menuAction(() => useStore.getState().openEditor(menu.node.session))}>{trUi("Edit")}</button>
        <button role="menuitem" disabled={!menuKeys.some(k => k !== ROOT)} onClick={() => menuAction(() => askDelete(menuKeys))}>{trUi("Delete")}<kbd>Del</kbd></button>
        <button role="menuitem" disabled={!menuKeys.some(k => k !== ROOT)} onClick={() => menuAction(() => duplicate(menuKeys))}>{trUi("Duplicate")}</button>
        <div role="separator" />
        <button role="menuitem" onClick={() => menuAction(() => useStore.getState().setImportOpen(true))}>{trUi("Import / Export sessions…")}</button>
        <div role="separator" />
        <button role="menuitem" onClick={() => menuAction(() => allExpanded(true, menu.node.kind === "session" ? root : menu.node))}>{trUi("Expand folders")}</button>
        <button role="menuitem" onClick={() => menuAction(() => allExpanded(false, menu.node.kind === "session" ? root : menu.node))}>{trUi("Collapse folders")}</button>
      </div>
    </div>, document.body)}
    {dialog && createPortal(<div className="modal-backdrop tree-dialog-backdrop" onKeyDown={e => {
      if (e.key === "Escape") { e.preventDefault(); closeDialog(); }
      if (e.key === "Tab") { const els = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button")]; const at = els.indexOf(document.activeElement as HTMLElement); if (e.shiftKey && at <= 0) { e.preventDefault(); els.at(-1)?.focus(); } else if (!e.shiftKey && at === els.length - 1) { e.preventDefault(); els[0]?.focus(); } }
      e.stopPropagation();
    }}><form className="modal tree-dialog" role="dialog" aria-modal="true" aria-labelledby="tree-dialog-title" onSubmit={e => {
      e.preventDefault();
      try {
        if (dialog.kind === "folder") {
          const path = joinPath(dialog.parent, validName(folderName));
          if (folderPaths({ sessions, extraFolders }).includes(path)) throw new Error("A folder with this name already exists.");
          useStore.getState().addFolder(path); expandParents(dialog.parent); setSelected([folderKey(path)]); setFocused(folderKey(path)); anchor.current = folderKey(path);
        } else {
          const parent = index.get(dialog.keys[0])?.parent || ROOT;
          useStore.getState().deleteTree(dialog.keys); setSelected([parent]); setFocused(parent); anchor.current = parent;
        }
        closeDialog();
      } catch (e) { setError(errorText(e)); }
    }}>
      <div className="modal-title" id="tree-dialog-title">{dialog.kind === "folder" ? trUi("New folder") : trUi("Delete saved items?")}</div>
      {dialog.kind === "folder" ? <><div className="modal-note">In: {dialog.parent || "User sessions"}</div><input aria-label={trUi("Folder name")} autoFocus value={folderName} onFocus={e => e.target.select()} onChange={e => setFolderName(e.target.value)} /></>
        : <><p className="tree-dialog-names">{dialog.names}</p><p>{dialog.count} saved session(s) will be removed. This does not close running connections.</p></>}
      {error && <p role="alert" className="tree-error">{error}</p>}
      <div className="modal-buttons"><button type="button" autoFocus={dialog.kind === "delete"} onClick={closeDialog}>{trUi("Cancel")}</button><button type="submit" className="primary">{dialog.kind === "folder" ? trUi("Create") : trUi("Delete")}</button></div>
    </form></div>, document.body)}
  </div>;
}
