import {readPrefs} from './Preferences';
import {t as trUi} from "../uiLang";
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { useStore, type Tab, type Pane } from "../store";

const LIGHT = {
  background: "#ffffff", foreground: "#1e1e1e", cursor: "#1e1e1e",
  selectionBackground: "#add6ff",
  black: "#000000", red: "#cd3131", green: "#00bc00", yellow: "#949800",
  blue: "#0451a5", magenta: "#bc05bc", cyan: "#0598bc", white: "#555555",
  brightBlack: "#666666", brightRed: "#cd3131", brightGreen: "#14ce14",
  brightYellow: "#b5ba00", brightBlue: "#0451a5", brightMagenta: "#bc05bc",
  brightCyan: "#0598bc", brightWhite: "#a5a5a5",
};
const DARK = {
  background: "#1e1e1e", foreground: "#d4d4d4", cursor: "#d4d4d4",
  selectionBackground: "#264f78",
  black: "#000000", red: "#cd3131", green: "#0dbc79", yellow: "#e5e510",
  blue: "#2472c8", magenta: "#bc3fbc", cyan: "#11a8cd", white: "#e5e5e5",
  brightBlack: "#666666", brightRed: "#f14c4c", brightGreen: "#23d18b",
  brightYellow: "#f5f543", brightBlue: "#3b8eea", brightMagenta: "#d670d6",
  brightCyan: "#29b8db", brightWhite: "#ffffff",
};

export default function TerminalTab({ tab, pane }: { tab: Tab; pane: Pane }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const theme = useStore((s) => s.theme);
  const multiExec = useStore((s) => s.multiExec);
  const searchOpen = useStore((s) => s.searchFor === pane.id);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [query, setQuery] = useState("");
  const isSsh = pane.kind === "ssh";
  const isTelnet = pane.kind === "telnet";

  useEffect(() => {
    const host = hostRef.current!;
    const pref=readPrefs();
    const term = new Terminal({
      fontFamily:pref.font+", monospace",
      fontSize: pref.size,
      cursorBlink: true,
      scrollback: pref.history,
      theme: useStore.getState().theme === "dark" ? DARK : LIGHT,
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(new WebLinksAddon());
    term.open(host);
    fit.fit();
    const apply=()=>{const p=readPrefs();term.options.fontFamily=p.font+', monospace';term.options.fontSize=p.size;term.options.scrollback=p.history;fit.fit()};window.addEventListener('terminal-preferences',apply);const selected=()=>{if(readPrefs().copy&&term.hasSelection())void navigator.clipboard.writeText(term.getSelection()).catch(()=>{})};host.addEventListener('pointerup',selected);
    termRef.current = term;
    searchRef.current = search;

    const api = isSsh ? window.portico.ssh : isTelnet ? window.portico.telnet : window.portico.pty;
    let disposed = false;
    const offData = api.onData((id: string, data: string) => {
      if (id === pane.id && !disposed) term.write(data);
    });
    const offExit = api.onExit((id: string, code: number, msg?: string) => {
      if (id !== pane.id || disposed) return;
      term.writeln(`\x0d\n\x1b[90m[${isSsh || isTelnet ? "connection closed" : "process exited"}${msg ? `: ${msg}` : ` (code ${code})`}]\x1b[0m`);
      useStore.getState().markPaneDead(tab.id, pane.id);
    });
    const inputDisp = term.onData((data) => useStore.getState().sendInput(pane.id, data));
    const resizeDisp = term.onResize(({ cols, rows }) => api.resize(pane.id, cols, rows));

    if (isSsh || isTelnet) {
      const proto = isTelnet ? "Telnet" : "SSH";
      const target = isTelnet ? `${pane.ssh?.host}:${pane.ssh?.port ?? 23}` : `${pane.ssh?.username}@${pane.ssh?.host}:${pane.ssh?.port}`;
      term.writeln(`\x1b[90mConnecting to ${target}…\x1b[0m`);
      const connApi = isTelnet ? window.portico.telnet : window.portico.ssh;
      connApi
        .connect(pane.id, pane.profileId ?? "")
        .then((r: { ok: boolean; error?: string }) => {
          if (disposed) return;
          if (r.ok) {
            useStore.getState().pushLog(`${proto} connected: ${tab.title}`);
            if(isSsh)useStore.setState(s=>{const focused=s.focusedPane?.tabId===tab.id?s.focusedPane.paneId:s.tabs.find(t=>t.id===tab.id)?.panes[0]?.id;return {tabs:s.tabs.map(t=>t.id===tab.id?{...t,panes:t.panes.map(p=>p.id===pane.id?{...p,sshReady:true}:p)}:t),...(s.activeId===tab.id&&focused===pane.id?{sidebarPage:'sftp' as const,sidebarVisible:true}:{})}});
            connApi.resize(pane.id, term.cols, term.rows);
          } else {
            term.writeln(`\x1b[31m${proto} error: ${r.error}\x1b[0m`);
            useStore.getState().markPaneDead(tab.id, pane.id);
          }
        })
        .catch((e: unknown) => term.writeln(`\x1b[31m${proto} error: ${e}\x1b[0m`));
    } else {
      window.portico.pty
        .start(pane.id, term.cols, term.rows)
        .then(() => useStore.getState().pushLog(`PTY started for ${tab.title}`))
        .catch((e) => term.writeln(`\x1b[31mFailed to start shell: ${e}\x1b[0m`));
    }

    const ro = new ResizeObserver(() => {
      if (!disposed && host.clientWidth > 0) fit.fit();
    });
    ro.observe(host);

    return () => {
      disposed = true;
      ro.disconnect();
      offData();
      offExit();
      inputDisp.dispose();
      resizeDisp.dispose();
      if (isSsh) window.portico.ssh.disconnect(pane.id);
      else if (isTelnet) window.portico.telnet.disconnect(pane.id);
      else window.portico.pty.kill(pane.id);
      window.removeEventListener('terminal-preferences',apply);host.removeEventListener('pointerup',selected);term.dispose();
      termRef.current = null;
      searchRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id]);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = theme === "dark" ? DARK : LIGHT;
  }, [theme]);

  useEffect(() => {
    if (searchOpen) setTimeout(() => searchInputRef.current?.focus(), 30);
  }, [searchOpen]);

  const doSearch = (back: boolean) => {
    if (!query || !searchRef.current) return;
    const opts = { decorations: { matchBackground: "#add6ff", activeMatchBackground: "#ff9632", matchOverviewRuler: "#add6ff", activeMatchColorOverviewRuler: "#ff9632" } };
    if (back) searchRef.current.findPrevious(query, opts);
    else searchRef.current.findNext(query, opts);
  };

  const saveOutput = async () => {
    const term = termRef.current;
    if (!term) return;
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? "");
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    await window.portico.saveText(lines.join("\x0d\n"), `${tab.title.replace(/[^\w@.-]/g, "_")}.txt`);
  };

  const copyAll = async () => {
    const term = termRef.current;
    if (!term) return;
    term.selectAll();
    const sel = term.getSelection();
    term.clearSelection();
    if (sel) await navigator.clipboard.writeText(sel);
  };

  return (
    <div
      className={`terminal-wrap ${multiExec ? "multiexec" : ""}`}
      onMouseDown={() => useStore.getState().setFocusedPane(tab.id, pane.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        // Keep the menu inside the window instead of letting it clip at the edge.
        const MENU_W = 220;
        const MENU_H = 176;
        const x = Math.max(4, Math.min(e.clientX, window.innerWidth - MENU_W - 4));
        const y = Math.max(4, Math.min(e.clientY, window.innerHeight - MENU_H - 4));
        setMenu({ x, y });
      }}
    >
      {searchOpen && (
        <div className="term-searchbar">
          <input
            ref={searchInputRef}
            value={query}
            placeholder={trUi("Find…")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") doSearch(e.shiftKey);
              if (e.key === "Escape") useStore.getState().setSearchFor(null);
            }}
          />
          <button className="mini-btn" onClick={() => doSearch(true)} title={trUi("Previous (Shift+Enter)")}>↑</button>
          <button className="mini-btn" onClick={() => doSearch(false)} title={trUi("Next (Enter)")}>↓</button>
          <button className="mini-btn" onClick={() => useStore.getState().setSearchFor(null)}>×</button>
        </div>
      )}
      <div className="terminal-host" ref={hostRef} />
      {menu && (
        <>
          <div className="ctx-backdrop" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div className="ctx-menu" style={{ left: menu.x, top: menu.y }}>
            <div onClick={() => { setMenu(null); useStore.getState().setSearchFor(pane.id); }}>{trUi("Find… (Ctrl+Shift+F)")}</div>
            <div onClick={() => { setMenu(null); copyAll(); }}>{trUi("Copy all output")}</div>
            <div onClick={() => { setMenu(null); saveOutput(); }}>{trUi("Save output to file…")}</div>
            <div onClick={async () => {
              setMenu(null);
              const text = await navigator.clipboard.readText();
              // Route paste through the store so Telnet, MultiExec and macro recording stay consistent.
              if (text) useStore.getState().sendInput(pane.id, text);
            }}>{trUi("Paste")}</div>
            <div onClick={() => { setMenu(null); termRef.current?.clear(); }}>{trUi("Clear viewport")}</div>
          </div>
        </>
      )}
    </div>
  );
}
