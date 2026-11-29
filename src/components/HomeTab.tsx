import {t as trUi} from "../uiLang";
import { useStore } from "../store";

export default function HomeTab() {
  const { openTab, openEditor, theme, toggleTheme, sessions, recent, connectSession } = useStore();
  const recentSessions = recent.map((id) => sessions.find((s) => s.id === id)).filter(Boolean).slice(0, 8);
  const label = (s: { protocol: string; cfg: { username: string; host: string; port: number } }) =>
    s.protocol === "ssh" ? `${s.cfg.username}@${s.cfg.host}:${s.cfg.port}` : `${s.cfg.host}:${s.cfg.port}`;
  return (
    <div className="home">
      <div className="home-hero">
        <div className="home-logo">Portico</div>
        <div className="home-sub">{trUi("Terminal and session workspace")}</div>
      </div>
      <div className="home-actions">
        <button className="home-btn" onClick={() => openTab("local")}>{trUi("▣ Start local terminal")}</button>
        <button className="home-btn" onClick={() => openEditor()}>{trUi("🖧 New session")}</button>
        <button className="home-btn" onClick={toggleTheme}>
          {theme === "light" ? trUi("🌙 Switch to dark theme") : trUi("☀ Switch to light theme")}
        </button>
      </div>
      {recentSessions.length > 0 && (
        <div className="home-recent">
          <div className="home-recent-title">{trUi("Recent sessions")}</div>
          {recentSessions.map((s) => s && (
            <div key={"r-" + s.id} className="home-session" onClick={() => connectSession(s)}>
              {s.protocol === "telnet" ? "📟" : s.protocol === "rdp" ? "🖥" : "🖧"} {s.name} <span className="home-session-host">{label(s)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="home-recent">
        <div className="home-recent-title">{trUi("Saved sessions")}</div>
        {sessions.length === 0 ? (
          <div className="tree-empty">{trUi("Create a session with “New session”")}</div>
        ) : (
          sessions.map((s) => (
            <div key={s.id} className="home-session" onClick={() => connectSession(s)}>
              {s.protocol === "telnet" ? "📟" : s.protocol === "rdp" ? "🖥" : "🖧"} {s.name} <span className="home-session-host">{label(s)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
