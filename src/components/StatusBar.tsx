import {t as trUi} from "../uiLang";
import { useStore } from "../store";

export default function StatusBar() {
  const { theme, toggleTheme, tabs, multiExec, recording, broadcastIds, profileError } = useStore();
  const active = tabs.find((t) => t.id === useStore.getState().activeId);
  return (
    <div className="statusbar">
      <span className="status-left">{active ? active.title : ""}{multiExec && <span className="status-multiexec">MULTI-EXEC · {broadcastIds.length} panes</span>}{recording && <span className="status-rec">{trUi("● REC")}</span>}</span>
      <span className="status-right">
        {profileError && <span className="status-rec" role="alert" title={profileError}>Profile error: {profileError}</span>}
        <span className="status-note">{trUi("Portico 0.1 — early preview")}</span>
        <button className="theme-toggle" onClick={toggleTheme} title={trUi("Toggle light/dark theme")}>
          {theme === "light" ? "🌙 Dark" : "☀ Light"}
        </button>
      </span>
    </div>
  );
}