import type { SavedSession } from "./store";

export const ROOT = "root";
export const folderKey = (path: string) => path ? `folder:${path}` : ROOT;
export const sessionKey = (id: string) => `session:${id}`;
export const folderPath = (path = "") => path.replace(/\\/g, "/").split("/").filter(Boolean).join("/");
export const parentPath = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const baseName = (path: string) => path.split("/").at(-1) || "";
export const isWithin = (path: string, parent: string) => path === parent || path.startsWith(parent + "/");
export const joinPath = (parent: string, name: string) => parent ? `${parent}/${name}` : name;
export type TreeData = { sessions: SavedSession[]; extraFolders: string[] };
export type TreeNode = {
  key: string; kind: "root" | "folder" | "session"; name: string; path: string;
  parent: string | null; children: TreeNode[]; session?: SavedSession;
};
export type TreeRow = { node: TreeNode; depth: number; pos: number; size: number };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Materialize implicit parents and retain explicitly empty folders. */
export function folderPaths(data: TreeData): string[] {
  const result = new Set<string>();
  for (const raw of [...data.extraFolders, ...data.sessions.map(s => s.folder || "")]) {
    const parts = folderPath(raw).split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) result.add(parts.slice(0, i).join("/"));
  }
  return [...result].sort(collator.compare);
}
export function buildTree(data: TreeData): TreeNode {
  const root: TreeNode = { key: ROOT, kind: "root", name: "User sessions", path: "", parent: null, children: [] };
  const dirs = new Map<string, TreeNode>([["", root]]);
  const ensure = (path: string): TreeNode => {
    const found = dirs.get(path); if (found) return found;
    const parent = ensure(parentPath(path));
    const node: TreeNode = { key: folderKey(path), kind: "folder", name: baseName(path), path, parent: parent.key, children: [] };
    dirs.set(path, node); parent.children.push(node); return node;
  };
  for (const path of folderPaths(data)) ensure(path);
  for (const session of data.sessions) {
    const path = folderPath(session.folder);
    ensure(path).children.push({ key: sessionKey(session.id), kind: "session", name: session.name, path,
      parent: folderKey(path), children: [], session });
  }
  const sort = (node: TreeNode) => {
    node.children.sort((a, b) => Number(a.kind === "session") - Number(b.kind === "session") || collator.compare(a.name, b.name) || a.key.localeCompare(b.key));
    node.children.forEach(sort);
  };
  sort(root); return root;
}
export function indexTree(root: TreeNode): Map<string, TreeNode> {
  const nodes = new Map<string, TreeNode>();
  const visit = (node: TreeNode) => { nodes.set(node.key, node); node.children.forEach(visit); };
  visit(root); return nodes;
}
export function filterTree(root: TreeNode, query: string): TreeNode {
  const needle = query.trim().toLocaleLowerCase(); if (!needle) return root;
  const visit = (node: TreeNode): TreeNode | null => {
    const s = node.session;
    const text = [node.name, node.path, s?.cfg.host, s?.cfg.username, s?.protocol].filter(Boolean).join(" ").toLocaleLowerCase();
    const children = node.children.map(visit).filter((n): n is TreeNode => !!n);
    return node.kind === "root" || text.includes(needle) || children.length ? { ...node, children } : null;
  };
  return visit(root)!;
}
export function flattenTree(root: TreeNode, expanded: Record<string, boolean>, filtering = false): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (node: TreeNode, depth: number, pos: number, size: number) => {
    rows.push({ node, depth, pos, size });
    if (filtering || (expanded[node.key] ?? node.kind === "root")) node.children.forEach((child, i) => visit(child, depth + 1, i + 1, node.children.length));
  };
  visit(root, 0, 1, 1); return rows;
}
export function topSelection(data: TreeData, keys: string[]): TreeNode[] {
  const index = indexTree(buildTree(data));
  const selected = [...new Set(keys)].map(k => index.get(k)).filter((n): n is TreeNode => !!n && n.kind !== "root");
  return selected.filter(n => !selected.some(p => p.kind === "folder" && p !== n && isWithin(n.path, p.path)));
}
export function selectedSessionIds(data: TreeData, keys: string[]): Set<string> {
  const nodes = topSelection(data, keys);
  return new Set(data.sessions.filter(s => nodes.some(n => n.session?.id === s.id || n.kind === "folder" && isWithin(folderPath(s.folder), n.path))).map(s => s.id));
}
export function validName(name: string): string {
  name = name.trim();
  if (!name || name === "." || name === ".." || /[\\/\x00-\x1f]/.test(name)) throw new Error("Use a non-empty name without / or \\.");
  return name;
}
/** Atomic subtree relocation; validate every destination before touching data. */
export function relocateTree(data: TreeData, keys: string[], destination: string): TreeData {
  destination = folderPath(destination);
  const folders = folderPaths(data);
  if (destination && !folders.includes(destination)) throw new Error("Destination folder does not exist.");
  const nodes = topSelection(data, keys);
  const mappings = nodes.filter(n => n.kind === "folder").map(n => ({ from: n.path, to: joinPath(destination, n.name) }));
  const claimed = new Set<string>();
  for (const { from, to } of mappings) {
    if (isWithin(destination, from)) throw new Error("A folder cannot be moved inside itself.");
    if (from !== to && (folders.includes(to) || claimed.has(to))) throw new Error(`A folder named “${baseName(to)}” already exists here.`);
    claimed.add(to);
  }
  const remap = (path: string) => {
    const m = mappings.find(m => isWithin(path, m.from));
    return m ? m.to + path.slice(m.from.length) : path;
  };
  const direct = new Set(nodes.flatMap(n => n.session ? [n.session.id] : []));
  return {
    sessions: data.sessions.map(s => {
      const path = direct.has(s.id) ? destination : remap(folderPath(s.folder));
      return path === folderPath(s.folder) ? s : { ...s, folder: path || undefined };
    }),
    extraFolders: [...new Set(folders.map(remap))],
  };
}
export function renameTreeNode(data: TreeData, key: string, name: string): TreeData {
  name = validName(name);
  const node = indexTree(buildTree(data)).get(key);
  if (!node || node.kind === "root") throw new Error("This item cannot be renamed.");
  if (node.session) return { ...data, sessions: data.sessions.map(s => s.id === node.session!.id ? { ...s, name } : s) };
  const to = joinPath(parentPath(node.path), name);
  const folders = folderPaths(data);
  if (to !== node.path && folders.includes(to)) throw new Error("A folder with this name already exists.");
  const remap = (path: string) => isWithin(path, node.path) ? to + path.slice(node.path.length) : path;
  return { sessions: data.sessions.map(s => { const old = folderPath(s.folder); const path = remap(old); return old === path ? s : { ...s, folder: path }; }), extraFolders: folders.map(remap) };
}
export function deleteTreeNodes(data: TreeData, keys: string[]): TreeData {
  const nodes = topSelection(data, keys);
  const ids = selectedSessionIds(data, keys);
  return { sessions: data.sessions.filter(s => !ids.has(s.id)), extraFolders: folderPaths(data).filter(path => !nodes.some(n => n.kind === "folder" && isWithin(path, n.path))) };
}
export function duplicateTreeNodes(data: TreeData, keys: string[], makeId: (sourceId:string) => string): { data: TreeData; keys: string[] } {
  const nodes = topSelection(data, keys);
  const sessions = [...data.sessions]; const extraFolders = folderPaths(data); const created: string[] = [];
  const unique = (name: string, exists: (s: string) => boolean) => {
    let result = `${name} (copy)`; let i = 2;
    while (exists(result)) result = `${name} (copy ${i++})`; return result;
  };
  for (const node of nodes) {
    if (node.session) {
      const copy = structuredClone(node.session); copy.id = makeId(node.session.id);
      copy.name = unique(copy.name, name => sessions.some(s => folderPath(s.folder) === node.path && s.name === name));
      sessions.push(copy); created.push(sessionKey(copy.id));
    } else {
      const to = unique(node.path, path => extraFolders.includes(path));
      extraFolders.push(...folderPaths(data).filter(path => isWithin(path, node.path)).map(path => to + path.slice(node.path.length)));
      sessions.push(...data.sessions.filter(s => isWithin(folderPath(s.folder), node.path)).map(s => ({ ...structuredClone(s), id: makeId(s.id), folder: to + folderPath(s.folder).slice(node.path.length) })));
      created.push(folderKey(to));
    }
  }
  return { data: { sessions, extraFolders }, keys: created };
}
