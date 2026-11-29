import { create } from "zustand";
import { relocateTree, renameTreeNode } from "./sessionTreeModel";

export interface SshTarget {
  host: string;
  port: number;
  username: string;
  auth: "password" | "key" | "agent";
  hasPassword?: boolean;
  hasPassphrase?: boolean;
  password?: string;
  privateKeyPath?: string;
  passphrase?: string;
}
export interface SshConfig extends SshTarget {
  rdpCardLogin?:boolean;rdpCards?:boolean;
  rdpQuality?:'auto'|'slow'|'normal'|'lan';rdpSize?:string;rdpFit?:boolean;
  autoLogin?: boolean;
  jump?: SshTarget | null;
}
export interface SavedSession {
  id: string;
  name: string;
  protocol: "ssh" | "telnet" | "rdp";
  cfg: SshConfig;
  folder?: string;
}

export type TabKind = "rdp" | "home" | "local" | "ssh" | "telnet";
export type Layout = "1" | "2h" | "2v" | "4";
export interface Pane {
  sshReady?:boolean;
  id: string;
  kind: "local" | "ssh" | "telnet";
  ssh?: SshConfig;
  profileId?: string;
  alive: boolean;
}
export interface Tab {
  id: string;
  kind: TabKind;
  title: string;
  alive: boolean;
  ssh?: SshConfig;
  profileId?: string;
  layout: Layout;
  panes: Pane[];
}
export interface Macro {
  id: string;
  name: string;
}
export type SidebarPage = "sessions" | "tools" | "macros" | "sftp" | "tabs" | "log";
export type Theme = "light" | "dark";

interface State {
  tabs: Tab[];
  activeId: string;
  sidebarVisible: boolean;
  sidebarPage: SidebarPage;
  theme: Theme;
  vaultLocked: boolean;
  profileError: string;
  profileReady: boolean;
  log: string[];
  sessions: SavedSession[];
  recent: string[];
  extraFolders: string[];
  editorOpen: boolean;
  editingSession: SavedSession | null;
  editorFolder: string;
  newSessionInFolder: (folder: string) => void;
  moveTree: (keys: string[], destination: string) => void;
  renameTree: (key: string, name: string) => void;
  deleteTree: (keys: string[]) => void;
  duplicateTree: (keys: string[]) => Promise<string[]>;
  tunnelsOpen: boolean;
  importOpen: boolean;
  setImportOpen: (v: boolean) => void;
  applyProfiles: (r: ProfileSnapshot) => void;
  broadcastIds: string[];
  recordPane: string | null;
  cancelRecording: () => void;
  multiExec: boolean;
  macros: Macro[];
  recording: boolean;
  recData: string;
  searchFor: string | null;
  focusedPane: { tabId: string; paneId: string } | null;
  openTab: (kind: TabKind, title?: string, ssh?: SshConfig, profileId?: string) => string;
  closeTab: (id: string) => void;
  setActive: (id: string) => void;
  renameTab: (id: string, title: string) => void;
  markPaneDead: (tabId: string, paneId: string) => void;
  setSplit: (tabId: string, layout: Layout) => void;
  toggleSidebar: () => void;
  setSidebarPage: (p: SidebarPage) => void;
  toggleTheme: () => void;
  pushLog: (line: string) => void;
  saveSession: (s: SavedSession) => Promise<SavedSession | null>;
  deleteSession: (id: string) => void;
  moveSession: (id: string, folder: string | undefined) => void;
  addFolder: (name: string) => void;
  openEditor: (s?: SavedSession | null) => void;
  connectSession: (s: SavedSession) => void;
  setTunnelsOpen: (v: boolean) => void;
  toggleMultiExec: () => void;
  startRecording: () => void;
  appendRecording: (data: string) => void;
  stopRecording: (name: string) => void;
  deleteMacro: (id: string) => void;
  setSearchFor: (paneId: string | null) => void;
  setFocusedPane: (tabId: string, paneId: string) => void;
  activePaneId: () => string | null;
  sendInput: (paneId: string, data: string) => void;
}

let counter = 0;
const newId = () => `tab-${++counter}-${Date.now().toString(36)}`;

function load<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
/** Persisted arrays are untrusted: a wrong shape must not blank the app. */
function loadArray<T>(key: string): T[] {
  const value = load<unknown>(key, []);
  return Array.isArray(value) ? (value as T[]) : [];
}
function persist(key: string, v: unknown) {
  localStorage.setItem(key, JSON.stringify(v));
}

export type ProfileSnapshot = { sessions: SavedSession[]; extraFolders: string[]; macros: Macro[] };
let hydration: Promise<void>;
const profileError = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  useStore.setState({ profileError: msg });
  useStore.getState().pushLog(msg);
};
async function mutate<T extends ProfileSnapshot>(fn: () => Promise<T>): Promise<T> {
  await hydration;
  if (!useStore.getState().profileReady)
    throw Error("Profile storage is unavailable; existing data was kept");
  const r = await fn();
  useStore.getState().applyProfiles(r);
  return r;
}
const tree = (op: string, a: unknown, b?: unknown) => mutate(() => window.portico.profiles.tree(op, a, b));

const paneCount = (l: Layout) => (l === "1" ? 1 : l === "4" ? 4 : 2);

export const useStore = create<State>((set, get) => ({
  tabs: [{ id: "home", kind: "home", title: "Home", alive: true, layout: "1", panes: [] }],
  activeId: "home",
  sidebarVisible: true,
  sidebarPage: "sessions",
  theme: load<Theme>("portico.theme", "light"),
  vaultLocked: false,
  profileReady: false,
  profileError: "",
  broadcastIds: [],
  recordPane: null,
  log: [],
  sessions: [],
  recent: loadArray<string>("portico.recent"),
  extraFolders: [],
  editorOpen: false,
  editingSession: null,
  editorFolder: "",
  tunnelsOpen: false,
  multiExec: false,
  macros: [],
  recording: false,
  recData: "",
  searchFor: null,
  focusedPane: null,
  openTab: (kind, title, ssh, profileId) => {
    const id = newId();
    const n = get().tabs.filter((t) => t.kind === kind).length + 1;
    const tab: Tab = {
      id,
      kind,
      title:
        title ||
        (kind === "local"
          ? `Local terminal ${n}`
          : kind === "ssh" || kind === "telnet"
            ? `${ssh?.username || "user"}@${ssh?.host || "host"}`
            : "Home"),
      alive: true,
      ssh,
      profileId,
      layout: "1",
      panes:
        (kind === "home" || kind === "rdp")
          ? []
          : [
              {
                id,
                kind: kind === "ssh" ? "ssh" : kind === "telnet" ? "telnet" : "local",
                ssh,
                profileId,
                alive: true,
              },
            ],
    };
    set((s) => ({
      tabs: [...s.tabs, tab],
      activeId: id,
      multiExec: false,
      broadcastIds: [],
      recording: false,
      recData: "",
      recordPane: null,
      focusedPane: tab.panes[0] ? { tabId: id, paneId: id } : null,
    }));
    get().pushLog(`Opened ${tab.title}`);
    return id;
  },
  closeTab: (id) => {
    const s = get();
    if (id === "home") return;
    const idx = s.tabs.findIndex((t) => t.id === id);
    const tabs = s.tabs.filter((t) => t.id !== id);
    const activeId = s.activeId === id ? (tabs[Math.max(0, idx - 1)]?.id ?? "home") : s.activeId;
    set({
      tabs,
      activeId,
      multiExec: false,
      broadcastIds: [],
      recording: false,
      recData: "",
      recordPane: null,
      focusedPane: null,
      searchFor: null,
    });
  },
  setActive: (id) => {
    const tab = get().tabs.find((t) => t.id === id);
    set({
      activeId: id,
      multiExec: false,
      broadcastIds: [],
      recording: false,
      recData: "",
      recordPane: null,
      focusedPane: tab?.panes[0] ? { tabId: id, paneId: tab.panes[0].id } : null,
    });
  },
  renameTab: (id, title) => set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)) })),
  markPaneDead: (tabId, paneId) =>
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== tabId) return t;
        const panes = t.panes.map((p) => (p.id === paneId ? { ...p, alive: false } : p));
        return { ...t, panes, alive: panes.some((p) => p.alive) };
      }),
    })),
  setSplit: (tabId, layout) =>
    set((s) => ({
      multiExec: false,
      broadcastIds: [],
      recording: false,
      recData: "",
      recordPane: null,
      tabs: s.tabs.map((t) => {
        if (t.id !== tabId || t.kind === "home") return t;
        const want = paneCount(layout);
        const panes = [...t.panes];
        let n = panes.length;
        while (panes.length < want) {
          n++;
          panes.push({
            id: `${t.id}-p${n}-${Date.now().toString(36)}`,
            kind: t.kind === "ssh" ? "ssh" : t.kind === "telnet" ? "telnet" : "local",
            ssh: t.ssh,
            profileId: t.profileId,
            alive: true,
          });
        }
        return { ...t, layout, panes: panes.slice(0, want) };
      }),
    })),
  toggleSidebar: () => set((s) => ({ sidebarVisible: !s.sidebarVisible })),
  setSidebarPage: (p) => set({ sidebarPage: p, sidebarVisible: true }),
  toggleTheme: () =>
    set((s) => {
      const theme = s.theme === "light" ? "dark" : "light";
      persist("portico.theme", theme);
      return { theme };
    }),
  pushLog: (line) =>
    set((s) => ({ log: [...s.log.slice(-499), `${new Date().toLocaleTimeString()} ${line}`] })),
  applyProfiles: (r) =>
    set({
      sessions: r.sessions,
      extraFolders: r.extraFolders,
      macros: r.macros,
      profileError: "",
      vaultLocked: false,
    }),
  saveSession: async (sess) => {
    try {
      const r = await mutate(() => window.portico.profiles.save(sess));
      set({ editorOpen: false, editingSession: null });
      return r.sessions.find((x: SavedSession) => x.id === sess.id) ?? null;
    } catch (e) {
      profileError(e);
      return null;
    }
  },
  deleteSession: (id) => {
    void tree("delete", ["session:" + id]).catch(profileError);
  },
  moveSession: (id, dest) => {
    void tree("move", ["session:" + id], dest || "").catch(profileError);
  },
  addFolder: (name) => {
    void tree("folder", name).catch(profileError);
  },
  moveTree: (keys, dest) => {
    relocateTree(get(), keys, dest);
    void tree("move", keys, dest).catch(profileError);
  },
  renameTree: (key, name) => {
    renameTreeNode(get(), key, name);
    void tree("rename", key, name).catch(profileError);
  },
  deleteTree: (keys) => {
    void tree("delete", keys)
      .then((r) => {
        const recent = get().recent.filter((id) => r.sessions.some((s: SavedSession) => s.id === id));
        persist("portico.recent", recent);
        set({ recent });
      })
      .catch(profileError);
  },
  duplicateTree: async (keys) => {
    try {
      return (await tree("duplicate", keys)).keys;
    } catch (e) {
      profileError(e);
      return [];
    }
  },
  newSessionInFolder: (folder) => set({ editorOpen: true, editingSession: null, editorFolder: folder }),
  openEditor: (sess) =>
    set(
      sess === undefined
        ? { editorOpen: true, editingSession: null, editorFolder: "" }
        : { editorOpen: sess !== null, editingSession: sess, editorFolder: sess?.folder || "" },
    ),
  connectSession: (sess) => {
    if (!get().profileReady || get().vaultLocked) return;
    if (sess.protocol === "rdp") {
      get().openTab("rdp",sess.name,sess.cfg,sess.id);
    } else {
      get().openTab(sess.protocol === "telnet" ? "telnet" : "ssh", sess.name, sess.cfg, sess.id);
    }
    const recent = [sess.id, ...get().recent.filter((r) => r !== sess.id)].slice(0, 8);
    persist("portico.recent", recent);
    set({ recent });
  },
  setTunnelsOpen: (v) => set({ tunnelsOpen: v }),
  importOpen: false,
  setImportOpen: (v) => set({ importOpen: v }),
  toggleMultiExec: () => {
    if (get().multiExec) {
      set({ multiExec: false, broadcastIds: [] });
      return;
    }
    const tab = get().tabs.find((t) => t.id === get().activeId);
    const panes = tab?.panes.filter((p) => p.alive) ?? [];
    if (panes.length < 2) {
      get().pushLog("MultiExec needs two or more live panes in this tab");
      return;
    }
    const names = panes.map((_p, i) => `${tab!.title} / ${i + 1}`);
    if (!window.confirm("Send every keystroke to these panes only?\n" + names.join("\n"))) return;
    set({
      multiExec: true,
      broadcastIds: panes.map((p) => p.id),
      recording: false,
      recData: "",
      recordPane: null,
    });
  },
  startRecording: () => {
    const id = get().activePaneId();
    if (
      !id ||
      !window.confirm("Record input in the selected pane? Passwords typed manually will also be recorded.")
    )
      return;
    set({ recording: true, recordPane: id, recData: "", multiExec: false, broadcastIds: [] });
  },
  appendRecording: (data) => set((s) => ({ recData: (s.recData + data).slice(0, 1024 * 1024) })),
  cancelRecording: () => set({ recording: false, recData: "", recordPane: null }),
  stopRecording: (name) => {
    const data = get().recData;
    get().cancelRecording();
    if (data) void mutate(() => window.portico.profiles.saveMacro(name || "Macro", data)).catch(profileError);
  },
  deleteMacro: (id) => {
    void mutate(() => window.portico.profiles.deleteMacro(id)).catch(profileError);
  },
  setSearchFor: (paneId) => set({ searchFor: paneId }),
  setFocusedPane: (tabId, paneId) => set({ focusedPane: { tabId, paneId } }),
  sendInput: (paneId, data) => {
    const s = get();
    if (s.recording && paneId === s.recordPane) s.appendRecording(data);
    if (s.multiExec && s.broadcastIds.includes(paneId)) {
      for (const t of s.tabs)
        for (const p of t.panes) {
          if (!p.alive || t.id !== s.activeId || !s.broadcastIds.includes(p.id)) continue;
          (p.kind === "ssh"
            ? window.portico.ssh
            : p.kind === "telnet"
              ? window.portico.telnet
              : window.portico.pty
          ).write(p.id, data);
        }
      return;
    }
    const tab = s.tabs.find((t) => t.panes.some((p) => p.id === paneId));
    const pane = tab?.panes.find((p) => p.id === paneId);
    if (pane)
      (pane.kind === "ssh"
        ? window.portico.ssh
        : pane.kind === "telnet"
          ? window.portico.telnet
          : window.portico.pty
      ).write(paneId, data);
  },
  activePaneId: () => {
    const s = get();
    if (
      s.focusedPane &&
      s.tabs.some((t) => t.id === s.focusedPane!.tabId && t.panes.some((p) => p.id === s.focusedPane!.paneId))
    )
      return s.focusedPane.paneId;
    const tab = s.tabs.find((t) => t.id === s.activeId);
    return tab?.panes[0]?.id ?? null;
  },
}));

// Acknowledgement removes only the exact legacy values migrated by main. No decrypted data crosses the bridge.
async function hydrate() {
  try {
    const keys = ["sessions", "folders", "macros"] as const;
    const original = {
      sessions: localStorage.getItem("portico.sessions"),
      folders: localStorage.getItem("portico.folders"),
      macros: localStorage.getItem("portico.macros"),
    };
    const r = await window.portico.profiles.init(original);
    if (!r.migrated) throw Error("Migration not acknowledged");
    for (const k of keys) {
      const key = "portico." + k;
      if (original[k] !== null && localStorage.getItem(key) === original[k]) localStorage.removeItem(key);
    }
    useStore.getState().applyProfiles(r);
    useStore.setState({ profileReady: true });
  } catch (e) {
    useStore.setState({ vaultLocked: true, profileReady: false });
    profileError(e);
  }
}
hydration = hydrate();
