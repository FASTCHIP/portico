import {t as trUi} from "../uiLang";
import "./AgentAccess.css";
import { useEffect, useState } from "react";
import { useStore } from "../store";
type State = {
  active: boolean;
  connected: boolean;
  ssh: boolean;
  expires: number;
  id: string | null;
  mode: string;
  invitation: string | null;
  bridge: string;
  history: { time: string; event: string }[];
};
export default function AgentAccess() {
  const sessions = useStore((s) => s.sessions);
  const [show, S] = useState(false),
    [st, T] = useState<State | null>(null),
    [id, I] = useState(""),
    [mode, M] = useState("off"),
    [pem, C] = useState(""),
    [pw, P] = useState(""),
    [mins, L] = useState(15),
    [msg, E] = useState(""),
    [busy, B] = useState(false);
  const api = window.portico?.agentAdmin;
  useEffect(() => {
    if (!api) return;
    let live = true;
    const poll = () =>
      api
        .state()
        .then((v: State) => {
          if (live) T(v);
        })
        .catch(() => {});
    void poll();
    const t = setInterval(poll, show ? 900 : 2500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [api, show]);
  const blocked = !!st?.active || busy;
  const eligible = sessions.filter(
    (s) =>
      s.protocol === "ssh" &&
      s.cfg.auth === "password" &&
      s.cfg.hasPassword &&
      (!s.cfg.jump || (s.cfg.jump.auth === "password" && s.cfg.jump.hasPassword)),
  );
  const close = () => {
    P("");
    C("");
    E("");
    S(false);
  };
  useEffect(() => {
    if (!show) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [show]);
  const run = async (fn: () => Promise<unknown>, message: string) => {
    if (busy) return;
    B(true);
    E("");
    try {
      await fn();
      T(await api.state());
      E(message);
    } catch {
      E(trUi("Action denied or unavailable. Check the selected profile, saved credential and helper certificate."));
    } finally {
      B(false);
    }
  };
  const helper = mode === "login" || mode === "separate";
  const config = st?.invitation
    ? `mcp_servers:\n  portico:\n    command: node\n    args: ${JSON.stringify([st.bridge, st.invitation])}`
    : "";
  return (
    <>
      <button
        className="menu-item"
        id="agent-access"
        onClick={() => {
          E("");
          S(true);
        }}
      >
        {st?.active ? "● Agent access" : trUi("Agent access")}
      </button>
      {show && (
        <div className="agent-scrim">
          <section className="agent-panel" role="dialog" aria-modal="true" aria-label={trUi("Agent access")}>
            <header>
              <h2>{trUi("Agent access")}</h2>
              <button onClick={close} aria-label={trUi("Close agent access")}>
                ×
              </button>
            </header>
            <p>
              Share one saved SSH session with one local MCP client. The client receives a temporary alias,
              not the host, login, password or a terminal.
            </p>
            {st?.active ? (
              <>
                <strong>
                  {st.connected ? trUi("Client paired") : trUi("Waiting for client")}
                  {st.ssh ? " · SSH connected" : ""}
                </strong>
                <p>
                  Expires at {new Date(st.expires).toLocaleTimeString()} · sudo: {st.mode}
                </p>
                {!st.connected && (
                  <>
                    <label>{trUi("Hermes MCP configuration (paths only)")}<textarea readOnly value={config} rows={5} onFocus={(e) => e.target.select()} />
                    </label>
                    <small>{trUi("The invitation is consumed on first use. Do not share its contents.")}</small>
                  </>
                )}
                <button id="agent-revoke" onClick={() => run(() => api.revoke(), trUi("Access revoked."))}>{trUi("Revoke access and disconnect")}</button>
              </>
            ) : (
              <>
                <label>{trUi("Saved SSH password profile")}<select
                    id="agent-profile"
                    value={id}
                    onChange={(e) => {
                      I(e.target.value);
                      P("");
                      C("");
                    }}
                    disabled={blocked}
                  >
                    <option value="">{trUi("Select a profile…")}</option>
                    {eligible.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <small>{trUi("Connect manually first and verify the host fingerprint, including the jump host if used.")}</small>
                <label>{trUi("Sudo policy")}<select
                    id="agent-mode"
                    value={mode}
                    disabled={blocked}
                    onChange={(e) => {
                      M(e.target.value);
                      P("");
                      C("");
                    }}
                  >
                    <option value="off">{trUi("Disabled")}</option>
                    <option value="task-login">{trUi("Approve exact task once · saved login password · password-only sudo (no MFA)")}</option>
                    <option value="noninteractive">{trUi("Server already authorizes the action (no password)")}</option>
                    <option value="login">{trUi("Enrolled helper: use the saved SSH password")}</option>
                    <option value="separate">{trUi("Enrolled helper: separate saved sudo password")}</option>
                  </select>
                </label>
                {helper && (
                  <label>{trUi("Trusted helper certificate (public PEM, obtained from administrator)")}<textarea
                      id="agent-ca"
                      value={pem}
                      onChange={(e) => C(e.target.value)}
                      rows={3}
                      spellCheck={false}
                    />
                  </label>
                )}
                {mode === "separate" && (
                  <label>{trUi("Separate sudo password (blank to keep current)")}<input
                      id="agent-secret"
                      type="password"
                      autoComplete="new-password"
                      value={pw}
                      onChange={(e) => P(e.target.value)}
                    />
                    <button
                      disabled={!id || busy}
                      onClick={() =>
                        run(async () => {
                          try {
                            await api.separate(id, "");
                          } finally {
                            P("");
                          }
                        }, trUi("Separate credential removed."))
                      }
                    >{trUi("Remove stored sudo password")}</button>
                  </label>
                )}
                <label>{trUi("Access duration")}<select id="agent-duration" value={mins} onChange={(e) => L(Number(e.target.value))}>
                    {[5, 15, 30].map((x) => (
                      <option key={x} value={x}>
                        {x} min
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  id="agent-share"
                  disabled={!id || busy || (helper && !pem.trim())}
                  onClick={() =>
                    run(async () => {
                      if (mode === "separate" && pw) {
                        try {
                          await api.separate(id, pw);
                        } finally {
                          P("");
                        }
                      }
                      await api.share(id, mode, pem, mins);
                      C("");
                    }, trUi("Access granted."))
                  }
                >{trUi("Share selected session…")}</button>
              </>
            )}
            {!!msg && <p role="status">{msg}</p>}
            {!!st?.history.length && (
              <details>
                <summary>{trUi("Recent activity")}</summary>
                {st.history.slice(-6).map((e, i) => (
                  <div key={i}>
                    {new Date(e.time).toLocaleTimeString()} — {e.event}
                  </div>
                ))}
              </details>
            )}
          </section>
        </div>
      )}
    </>
  );
}
