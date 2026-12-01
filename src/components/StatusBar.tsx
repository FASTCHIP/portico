import { useEffect, useState } from "react";
import { t as trUi } from "../uiLang";
import { useStore } from "../store";
import { readPrefs } from "./Preferences";
import SshStatusLine from "./SshStatusLine";

export default function StatusBar() {
  const {
    theme,
    toggleTheme,
    tabs,
    activeId,
    focusedPane,
    multiExec,
    recording,
    broadcastIds,
    profileError,
  } = useStore();
  const [metrics, showMetrics] = useState(() => readPrefs().sshMetrics);
  useEffect(() => {
    const update = () => showMetrics(readPrefs().sshMetrics);
    window.addEventListener("terminal-preferences", update);
    return () => window.removeEventListener("terminal-preferences", update);
  }, []);
  const active = tabs.find((t) => t.id === activeId);
  const pane =
    (focusedPane?.tabId === activeId
      ? active?.panes.find((p) => p.id === focusedPane.paneId)
      : undefined) ?? active?.panes[0];
  const id =
    metrics && pane?.kind === "ssh" && pane.sshReady && pane.alive
      ? pane.id
      : null;
  return (
    <div className={"statusbar" + (id ? " ssh-footer" : "")}>
      <span className="status-left">
        <span className="status-target" title={active?.title}>
          {active?.title || ""}
        </span>
        {multiExec && (
          <span className="status-multiexec">
            MULTI-EXEC · {broadcastIds.length} panes
          </span>
        )}
        {recording && <span className="status-rec">{trUi("● REC")}</span>}
      </span>
      {id && <SshStatusLine key={id} paneId={id} />}
      <span className="status-right">
        {profileError && (
          <span className="status-rec" role="alert" title={profileError}>
            Profile error: {profileError}
          </span>
        )}
        <span className="status-note">
          {trUi("Portico 0.1 — early preview")}
        </span>
        <button
          className="theme-toggle"
          onClick={toggleTheme}
          title={trUi("Toggle light/dark theme")}
        >
          {theme === "light" ? "🌙 Dark" : "☀ Light"}
        </button>
      </span>
    </div>
  );
}
