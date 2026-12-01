import {t as trUi,t,isRu,toggleLanguage} from "../uiLang";
import { useStore } from "../store";
import AgentAccess from './AgentAccess';
import Preferences from './Preferences';
import About from './About';
import AccountBook from './AccountBook';

export default function Toolbar() {
  const {
    openTab,
    toggleSidebar,
    setSidebarPage,
    openEditor,
    setTunnelsOpen,
    multiExec,
    toggleMultiExec,
    tabs,
    activeId,
    setSplit,
  } = useStore();
  const active = tabs.find((t) => t.id === activeId);
  const cycleSplit = () => {
    if (!active || active.kind === "home") return;
    const order = ["1", "2h", "2v", "4"] as const;
    const next = order[(order.indexOf(active.layout) + 1) % order.length];
    setSplit(active.id, next);
  };
  const btn = (label: string, icon: string, onClick: () => void, title?: string, disabled = false) => (
    <button className="tbtn" onClick={onClick} title={title || label} disabled={disabled}>
      <span className="tbtn-icon">{icon}</span>
      <span className="tbtn-label">{label}</span>
    </button>
  );
  return (
    <div className="topbar">
      <div className="menubar">
        <button className="menu-item" onClick={() => setSidebarPage("sessions")}>{trUi("Sessions")}</button>
        <button className="menu-item" id="new-session" onClick={() => openEditor()}>{trUi("New session")}</button>
        <button className="menu-item" onClick={toggleSidebar}>{trUi("View sidebar")}</button>
        <button className="menu-item" id="theme-toggle" onClick={() => useStore.getState().toggleTheme()}>{trUi("Theme")}</button>
        <button className="menu-item" onClick={() => setSidebarPage("tools")}>{trUi("Tools")}</button>
        <button className="menu-item" onClick={() => setSidebarPage("macros")}>{trUi("Macros")}</button>
        <button id="topbar-log" className="menu-item" onClick={() => setSidebarPage("log")}>{trUi("Log")}</button>
        <button className="menu-item" id="topbar-import" onClick={()=>useStore.getState().setImportOpen(true)}>{t("Import…")}</button>
        <button className="menu-item" id="ui-language" onClick={toggleLanguage} title={t("Interface language")}>{isRu?'Язык: Русский':'Language: English'}</button>
        <AccountBook /><AgentAccess /><About />
      </div>
      <div className="toolbar">
        {btn(trUi("Session"), "🖥", () => openEditor(), trUi("Start a new session"))}
        {btn(
          `Split ${active && active.kind !== "home" ? active.layout : ""}`.trim(),
          "🔲",
          cycleSplit,
          trUi("Cycle split: 1 → 2h → 2v → 4"), !active || active.kind==="home" || active.kind==="rdp",
        )}
        <button
          className={`tb-btn ${multiExec ? "tb-active" : ""}`}
          onClick={toggleMultiExec}
          title={trUi("Multi-execution: send only to confirmed panes of this tab (Ctrl+Shift+M)")}
        >
          <span className="tb-icon">📡</span>
          <span className="tb-label">{trUi("MultiExec")}</span>
        </button>
        {btn(trUi("Tunneling"), "🔀", () => setTunnelsOpen(true), trUi("SSH tunneling"))}
        {btn(trUi("X server"), "✳", () => {}, trUi("X11 server is not implemented in this build"), true)}
        {btn(trUi("Macros"), "⏺", () => setSidebarPage("macros"), trUi("Macros"))}
        <Preferences/>
        <div className="toolbar-sep" />
        {btn(trUi("Sidebar"), "◧", toggleSidebar, trUi("Show/hide sidebar"))}
        {btn(trUi("Home"), "⌂", () => useStore.getState().setActive("home"), trUi("Home tab"))}
      </div>
    </div>
  );
}
