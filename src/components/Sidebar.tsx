import {t as trUi} from "../uiLang";
import { useRef, useState } from "react";
import { useStore, type SidebarPage } from "../store";
import SessionTree from "./SessionTree";
import TreeIcon, { type IconKind } from "./TreeIcon";
import SftpPanel from "./SftpPanel";

const RAIL: { page: SidebarPage; icon: string; title: string }[] = [
  { page: "sessions", icon: "📁", title: trUi("Sessions") },
  { page: "tools", icon: "🧰", title: trUi("Tools") },
  { page: "macros", icon: "⏺", title: trUi("Macros") },
  { page: "sftp", icon: "📂", title: "Sftp" },
  { page: "tabs", icon: "🗐", title: "Tabs" },
  { page: "log", icon: "📜", title: trUi("Log") },
];

export default function Sidebar() {
  const { sidebarPage, setSidebarPage, tabs, log,
          macros, recording, startRecording, stopRecording, deleteMacro, activePaneId } = useStore();
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem("portico.sidebar.width"));
    return Number.isFinite(saved) && saved >= 200 ? Math.min(640, saved) : 300;
  });
  const resize = useRef<{ x: number; width: number } | null>(null);
  const setSize = (value: number) => {
    const next = Math.max(200, Math.min(640, window.innerWidth - 280, value));
    setWidth(next); localStorage.setItem("portico.sidebar.width", String(next));
  };
  const [macroName, setMacroName] = useState("");

  const playMacro=(id:string)=>{const pane=activePaneId();if(pane)void window.portico.profiles.playMacro(id,pane).catch(e=>useStore.getState().pushLog(String(e)));};

  return (
    <div className="sidebar" style={{ width }}>
      <div className="rail">
        {RAIL.map((r) => (
          <button key={r.page} className={`rail-btn ${sidebarPage === r.page ? "active" : ""}`} title={r.title} aria-label={r.title} aria-pressed={sidebarPage === r.page} onClick={() => setSidebarPage(r.page)}>
            <TreeIcon kind={r.page === "sessions" ? "root" : r.page as IconKind} />
            <span className="rail-label">{r.title}</span>
          </button>
        ))}
      </div>
      <div className="sidebar-content">
        {sidebarPage === "sessions" && <SessionTree />}
        {sidebarPage === "macros" && (
          <div className="tree">
            <div className="tree-header">{trUi("Macros")}</div>
            {recording ? (
              <div className="macro-rec">
                <span className="rec-dot">●</span> Recording one pane…
                <input value={macroName} placeholder={trUi("Macro name")} onChange={(e) => setMacroName(e.target.value)} />
                <button onClick={() => { stopRecording(macroName); setMacroName(""); }}>{trUi("Stop & Save")}</button>
                <button onClick={()=>useStore.getState().cancelRecording()}>{trUi("Discard recording")}</button>
              </div>
            ) : (
              <div className="sidebar-actions"><button onClick={startRecording}>{trUi("⏺ Record new macro")}</button></div>
            )}
            <div className="tree-section">{trUi("Saved macros")}</div>
            {macros.length === 0 && <div className="tree-empty">{trUi("No macros yet")}</div>}
            {macros.map((m) => (
              <div key={m.id} className="tree-item session-item">
                <span className="session-name" title={trUi("Play in the focused pane only")} onClick={() => playMacro(m.id)}>⏵ {m.name}</span>
                <span className="session-ops"><button className="mini-btn" title={trUi("Delete")} onClick={() => deleteMacro(m.id)}>×</button></span>
              </div>
            ))}
            <div className="tree-note">{trUi("Record: start, type in the selected terminal, stop & save. Play: sends the recorded keystrokes to the focused terminal.")}</div>
          </div>
        )}
        {sidebarPage === "tools" && (
          <div className="tree">
            <div className="tree-header">{trUi("Tools")}</div>
            <div className="tree-item" onClick={() => useStore.getState().setTunnelsOpen(true)}>{trUi("🔀 SSH tunneling (port forwarding)")}</div>
            <div className="tree-item" onClick={() => setSidebarPage("sftp")}>{trUi("📂 SFTP browser")}</div>
            <div className="tree-item" onClick={() => useStore.getState().setImportOpen(true)}>{trUi("⥯ Import / Export sessions")}</div>
            <div className="tree-note">{trUi("Network and port scanners arrive in later phases.")}</div>
          </div>
        )}
        {sidebarPage === "sftp" && <SftpPanel />}
        {sidebarPage === "tabs" && (
          <div className="tree">
            <div className="tree-header">{trUi("Open tabs")}</div>
            {tabs.map((t) => (
              <div key={t.id} className="tree-item" onClick={() => useStore.getState().setActive(t.id)}>
                {t.title}{!t.alive ? " (closed)" : ""}
              </div>
            ))}
          </div>
        )}
        {sidebarPage === "log" && (
          <div className="tree">
            <div className="tree-header">{trUi("Session log")}</div>
            <pre className="log-pre">{log.join("\n") || "No events yet"}</pre>
          </div>
        )}
      </div>
      <div className="sidebar-resizer" role="separator" aria-label={trUi("Resize sidebar")} aria-orientation="vertical" aria-valuemin={200} aria-valuemax={640} aria-valuenow={width} tabIndex={0}
        onDoubleClick={() => setSize(300)} onKeyDown={e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setSize(width + (e.key === "ArrowLeft" ? -10 : 10)); } }}
        onPointerDown={e => { e.currentTarget.focus(); resize.current = { x: e.clientX, width }; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
        onPointerMove={e => { if (resize.current) setSize(resize.current.width + e.clientX - resize.current.x); }}
        onPointerUp={e => { resize.current = null; e.currentTarget.releasePointerCapture(e.pointerId); }} onPointerCancel={() => { resize.current = null; }} />
    </div>
  );
}
