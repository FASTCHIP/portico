import {t as trUi} from "./uiLang";
import { useState, useEffect } from "react";
import { useStore } from "./store";
import Toolbar from "./components/Toolbar";
import Sidebar from "./components/Sidebar";
import StatusBar from "./components/StatusBar";
import RdpTab from './components/RdpTab';
import TerminalTab from "./components/TerminalTab";
import HomeTab from "./components/HomeTab";
import SessionEditor from "./components/SessionEditor";
import TunnelingModal from "./components/TunnelingModal";
import AuthChallenge from "./components/AuthChallenge";
import RemoteEditor from './components/RemoteEditor';
import ImportModal from "./components/ImportModal";

function killPane(kind: string, id: string) {
  if (kind === "ssh") window.portico.ssh.disconnect(id);
  else if (kind === "telnet") window.portico.telnet.disconnect(id);
  else window.portico.pty.kill(id);
}

export default function App() {
  const [,refreshLang]=useState(0);useEffect(()=>{const update=()=>refreshLang(v=>v+1);window.addEventListener('portico-language',update);return ()=>window.removeEventListener('portico-language',update)},[]);
  const { tabs, activeId, sidebarVisible, theme } = useStore();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Global hotkeys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
          // Native modal windows own focus and keyboard actions; do not open a second editor underneath.
          if (document.querySelector('dialog[open].pc-dialog')) return;
          const st = useStore.getState();
          // Tab cycling must be handled before the general Ctrl+Shift branch,
          // otherwise Ctrl+Shift+Tab never reaches it.
          if (e.ctrlKey && e.key === "Tab") {
            e.preventDefault();
            const idx = st.tabs.findIndex((t) => t.id === st.activeId);
            const next = st.tabs[(idx + (e.shiftKey ? -1 : 1) + st.tabs.length) % st.tabs.length];
            st.setActive(next.id);
            return;
          }
          if (e.ctrlKey && e.shiftKey) {
        const k = e.key.toUpperCase();
        if (k === "T") { e.preventDefault(); st.openTab("local"); }
        else if (k === "N") { e.preventDefault(); st.openEditor(); }
        else if (k === "W") {
          e.preventDefault();
          const tab = st.tabs.find((t) => t.id === st.activeId);
          if (tab && tab.id !== "home") { tab.panes.forEach((p) => killPane(p.kind, p.id)); st.closeTab(tab.id); }
        }
        else if (k === "F") {
          e.preventDefault();
          const pid = st.activePaneId();
          if (pid) st.setSearchFor(pid);
        }
        else if (k === "M") { e.preventDefault(); st.toggleMultiExec(); }
              }
            };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const closeTab = (id: string) => {
    const tab = useStore.getState().tabs.find((t) => t.id === id);
    tab?.panes.forEach((p) => killPane(p.kind, p.id));
    useStore.getState().closeTab(id);
  };

  const active = tabs.find((t) => t.id === activeId);

  return (
    <div className="app">
      <Toolbar />
      <div className="workspace">
        {sidebarVisible && <Sidebar />}
        <div className="main-area">
          <div className="tabbar">
            {tabs.map((t) => (
              <div
                key={t.id}
                className={`tab ${t.id === activeId ? "active" : ""} ${!t.alive ? "dead" : ""}`}
                onClick={() => useStore.getState().setActive(t.id)}
                title={t.title}
              >
                <span className="tab-icon">{t.kind === "home" ? "⌂" : t.kind === "ssh" ? "🖧" : t.kind === "telnet" ? "📟" : "▣"}</span>
                <span className="tab-title">{t.title}</span>
                {t.id !== "home" && (
                  <span className="tab-close" onClick={(e) => { e.stopPropagation(); closeTab(t.id); }}>×</span>
                )}
              </div>
            ))}
            <div className="tab-new" title={trUi("New local terminal (Ctrl+Shift+T)")} onClick={() => useStore.getState().openTab("local")}>+</div>
          </div>
          <div className="tab-content">
            {tabs.map((t) => (
              <div key={t.id} className="tab-pane" style={{ display: t.id === activeId ? "flex" : "none" }}>
                {t.kind === "home" ? (
                  <HomeTab />
                                  ) : t.kind==='rdp'?<RdpTab tab={t}/>: (
                  <div className={`split split-${t.layout}`}>
                    {t.panes.map((p) => <TerminalTab key={p.id} tab={t} pane={p} />)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <StatusBar />
      <SessionEditor />
      <TunnelingModal />
      <ImportModal /><RemoteEditor />
      <AuthChallenge/>
      {active?.kind === "home" && null}
    </div>
  );
}
