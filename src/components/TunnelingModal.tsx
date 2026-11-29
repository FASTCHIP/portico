import {t as trUi} from "../uiLang";
import { useEffect, useState } from "react";
import { useStore } from "../store";

interface TunnelState {
  cfg: { id: string; sessionId: string; type: "local" | "remote" | "dynamic"; bindHost: string; bindPort: number; destHost?: string; destPort?: number };
  status: string;
  error?: string;
  connections: number;
  bytesIn: number;
  bytesOut: number;
}

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} K`;
  return `${(n / 1048576).toFixed(1)} M`;
}

export default function TunnelingModal() {
  const { tunnelsOpen, setTunnelsOpen, tabs } = useStore();
  const [list, setList] = useState<TunnelState[]>([]);
  const sshTabs = tabs.filter((t) => t.kind === "ssh" && t.alive);
  const [sessionId, setSessionId] = useState("");
  const [type, setType] = useState<"local" | "remote" | "dynamic">("local");
  const [bindPort, setBindPort] = useState(8080);
  const [destHost, setDestHost] = useState("127.0.0.1");
  const [destPort, setDestPort] = useState(80);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!tunnelsOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setTunnelsOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tunnelsOpen, setTunnelsOpen]);

  useEffect(() => {
    if (!tunnelsOpen) return;
    window.portico.tunnel.list().then((l: TunnelState[]) => setList(l));
    const off = window.portico.tunnel.onUpdate((l) => setList(l as TunnelState[]));
    return off;
  }, [tunnelsOpen]);

  useEffect(() => {
    if (!sessionId && sshTabs.length) setSessionId(sshTabs[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tunnelsOpen, sshTabs.length]);

  if (!tunnelsOpen) return null;

  const add = async () => {
    setError("");
    const sid = sessionId || sshTabs[0]?.id;
    if (!sid) { setError(trUi("Open an SSH session first")); return; }
    const r = await window.portico.tunnel.start({
      id: `tun-${Date.now().toString(36)}`,
      sessionId: sid,
      type,
      bindHost: "127.0.0.1",
      bindPort: Number(bindPort),
      destHost: type === "dynamic" ? undefined : destHost,
      destPort: type === "dynamic" ? undefined : Number(destPort),
    });
    if (!r.ok) setError(r.error || "Failed to start tunnel");
  };

  const tabName = (sid: string) => tabs.find((t) => t.id === sid)?.title ?? sid;

  return (
    <div className="modal-backdrop" onClick={() => setTunnelsOpen(false)}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">{trUi("SSH tunneling (port forwarding)")}</div>
        <table className="tunnel-table">
          <thead>
            <tr><th>{trUi("Type")}</th><th>{trUi("Listen")}</th><th>{trUi("Destination")}</th><th>{trUi("Session")}</th><th>{trUi("Status")}</th><th>{trUi("Conn")}</th><th>{trUi("Traffic")}</th><th></th></tr>
          </thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={8} className="tree-empty">{trUi("No active tunnels")}</td></tr>}
            {list.map((t) => (
              <tr key={t.cfg.id}>
                <td>{t.cfg.type === "local" ? trUi("Local") : t.cfg.type === "remote" ? trUi("Remote") : trUi("Dynamic (SOCKS5)")}</td>
                <td>{t.cfg.bindHost}:{t.cfg.bindPort}</td>
                <td>{t.cfg.type === "dynamic" ? "via SOCKS5" : `${t.cfg.destHost}:${t.cfg.destPort}`}</td>
                <td className="tunnel-sess">{tabName(t.cfg.sessionId)}</td>
                <td className={t.status === "active" ? "tunnel-ok" : "tunnel-err"} title={t.error}>{t.status}</td>
                <td>{t.connections}</td>
                <td>↓{fmtBytes(t.bytesIn)} ↑{fmtBytes(t.bytesOut)}</td>
                <td><button className="mini-btn" onClick={() => window.portico.tunnel.stop(t.cfg.id)}>{trUi("Stop")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="tunnel-form">
          <select value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            {sshTabs.length === 0 && <option value="">{trUi("No SSH sessions")}</option>}
            {sshTabs.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="local">{trUi("Local (L)")}</option>
            <option value="remote">{trUi("Remote (R)")}</option>
            <option value="dynamic">{trUi("Dynamic SOCKS5 (D)")}</option>
          </select>
          <input type="number" value={bindPort} onChange={(e) => setBindPort(Number(e.target.value))} title={trUi("Listen port")} />
          {type !== "dynamic" && (
            <>
              <input value={destHost} onChange={(e) => setDestHost(e.target.value)} placeholder="dest host" />
              <input type="number" value={destPort} onChange={(e) => setDestPort(Number(e.target.value))} title={trUi("Destination port")} />
            </>
          )}
          <button className="primary" onClick={add}>{trUi("Add tunnel")}</button>
        </div>
        {error && <div className="sftp-error">{error}</div>}
        <div className="modal-note">
          Local: listen here → reach a host via the SSH server. Remote: listen on the SSH server → reach a host near you. Dynamic: local SOCKS5 proxy through the session.
        </div>
        <div className="modal-buttons">
          <button onClick={() => setTunnelsOpen(false)}>{trUi("Close")}</button>
        </div>
      </div>
    </div>
  );
}