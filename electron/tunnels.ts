import { requireHost, requirePort, requireString } from "./security/validate";
import * as net from "net";
import type { Client, ClientChannel } from "ssh2";
import { getSshClient, onSessionClosed } from "./ssh";

export type TunnelType = "local" | "remote" | "dynamic";
export interface TunnelCfg {
  id: string;
  sessionId: string;
  type: TunnelType;
  bindHost: string;
  bindPort: number;
  destHost?: string;
  destPort?: number;
}
export interface TunnelState {
  cfg: TunnelCfg;
  status: "starting" | "active" | "error" | "stopped";
  error?: string;
  connections: number;
  bytesIn: number;
  bytesOut: number;
}

interface Tunnel extends TunnelState {
  server?: net.Server;
  remoteKey?: string; // for remote forwards: bindHost:bindPort on the ssh client
  sockets: Set<net.Socket>;
  channels: Set<ClientChannel>;
}

const tunnels = new Map<string, Tunnel>();
let send: (channel: string, ...args: unknown[]) => void = () => {};
export function setSender(fn: typeof send) {
  send = fn;
}

function snapshot(): TunnelState[] {
  return [...tunnels.values()].map(({ cfg, status, error, connections, bytesIn, bytesOut }) => ({
    cfg,
    status,
    error,
    connections,
    bytesIn,
    bytesOut,
  }));
}

/** Coalesce counter updates so a busy tunnel does not flood the renderer. */
let emitTimer: NodeJS.Timeout | null = null;
function emitSoon() {
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    send("tunnel:update", snapshot());
  }, 120);
}
function emitNow() {
  if (emitTimer) {
    clearTimeout(emitTimer);
    emitTimer = null;
  }
  send("tunnel:update", snapshot());
}

function trackSocket(t: Tunnel, sock: net.Socket) {
  t.sockets.add(sock);
  sock.on("close", () => t.sockets.delete(sock));
}
function trackChannel(t: Tunnel, ch: ClientChannel) {
  t.channels.add(ch);
  ch.on("close", () => t.channels.delete(ch));
}

/** Stop must terminate established connections, not just hide the list row. */
function destroyTunnel(t: Tunnel) {
  for (const sock of [...t.sockets]) {
    try {
      sock.destroy();
    } catch {
      /* noop */
    }
  }
  t.sockets.clear();
  for (const ch of [...t.channels]) {
    try {
      ch.close();
    } catch {
      /* noop */
    }
  }
  t.channels.clear();
}

function pipeCounted(t: Tunnel, a: NodeJS.ReadableStream, b: NodeJS.WritableStream, dir: "in" | "out") {
  a.on("data", (d: Buffer) => {
    if (dir === "in") t.bytesIn += d.length;
    else t.bytesOut += d.length;
    emitSoon();
  });
  a.pipe(b);
}

function bridge(t: Tunnel, sock: net.Socket, stream: ClientChannel) {
  t.connections++;
  trackSocket(t, sock);
  trackChannel(t, stream);
  emitSoon();
  pipeCounted(t, sock, stream, "in");
  pipeCounted(t, stream, sock, "out");
  const cleanup = () => {
    try {
      sock.destroy();
    } catch {
      /* noop */
    }
    try {
      stream.close();
    } catch {
      /* noop */
    }
  };
  sock.on("error", cleanup);
  stream.on("error", cleanup);
  sock.on("close", () => {
    try {
      stream.close();
    } catch {
      /* noop */
    }
  });
  stream.on("close", () => {
    try {
      sock.destroy();
    } catch {
      /* noop */
    }
  });
}

function forwardTo(t: Tunnel, client: Client, sock: net.Socket, host: string, port: number) {
  client.forwardOut(sock.remoteAddress || "127.0.0.1", sock.remotePort || 0, host, port, (err, stream) => {
    if (err) {
      sock.destroy();
      return;
    }
    if (sock.destroyed || tunnels.get(t.cfg.id) !== t) {
      stream.close();
      return;
    }
    bridge(t, sock, stream);
  });
}

// ---- SOCKS5 (dynamic) ----
function socks5Handler(t: Tunnel, client: Client, sock: net.Socket) {
  let buf: Buffer = Buffer.alloc(0);
  const deadline = setTimeout(() => sock.destroy(), 15000);
  sock.once("close", () => clearTimeout(deadline));
  let stage: "greet" | "request" | "connecting" | "piped" = "greet";
  trackSocket(t, sock);

  const reject = (code: number) => {
    sock.pause();
    try {
      sock.write(Buffer.from(code === 0xff ? [5, 255] : [5, code, 0, 1, 0, 0, 0, 0, 0, 0]));
    } catch {
      /* noop */
    }
    try {
      sock.end();
    } catch {
      /* noop */
    }
  };

  const read = (d: Buffer) => {
    if (stage === "piped") return;
    if (buf.length + d.length > 131072) {
      sock.destroy();
      return;
    }
    buf = Buffer.concat([buf, d]);
    if (stage === "greet") {
      if (buf.length < 2) return;
      if (buf[0] !== 5) {
        reject(7);
        return;
      }
      const nmethods = buf[1];
      if (buf.length < 2 + nmethods) return;
      const methods = new Set<number>();
      for (let i = 0; i < nmethods; i++) methods.add(buf[2 + i]);
      buf = buf.subarray(2 + nmethods);
      if (!methods.has(0)) {
        reject(0xff);
        return;
      } // only no-auth is supported
      sock.write(Buffer.from([5, 0]));
      stage = "request";
    }
    if (stage === "request") {
      if (buf.length < 4) return;
      const [ver, cmd, , atyp] = buf;
      if (ver !== 5 || cmd !== 1) {
        reject(7);
        return;
      }
      let host: string;
      let off: number;
      if (atyp === 1) {
        if (buf.length < 10) return;
        host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
        off = 8;
      } else if (atyp === 3) {
        if (buf.length < 5) return;
        const len = buf[4];
        if (buf.length < 5 + len + 2) return;
        host = buf.subarray(5, 5 + len).toString("utf8");
        off = 5 + len;
      } else if (atyp === 4) {
        if (buf.length < 22) return;
        const parts: string[] = [];
        for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(4 + i).toString(16));
        host = parts.join(":");
        off = 20;
      } else {
        reject(8);
        return;
      }
      const port = buf.readUInt16BE(off);
      const remainder = buf.subarray(off + 2);
      buf = Buffer.alloc(0);
      stage = "connecting";
      sock.pause();
      sock.removeListener("data", read);
      client.forwardOut(
        sock.remoteAddress || "127.0.0.1",
        sock.remotePort || 0,
        host,
        port,
        (err, stream) => {
          if (sock.destroyed || tunnels.get(t.cfg.id) !== t) {
            stream?.close();
            return;
          }
          if (err) {
            reject(5);
            return;
          }
          try {
            sock.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          } catch {
            reject(5);
            return;
          }
          // bytes coalesced with CONNECT are client payload, not protocol
          if (remainder.length) {
            try {
              stream.write(remainder);
            } catch {
              /* noop */
            }
          }
          stage = "piped";
          clearTimeout(deadline);
          bridge(t, sock, stream);
          sock.resume();
        },
      );
    }
  };
  sock.on("data", read);
  sock.on("error", () => sock.destroy());
}

// ---- remote forward dispatch ----
type RemoteHandler = (
  info: { destIP: string; destPort: number },
  accept: () => ClientChannel,
  reject: () => void,
) => void;
const remoteListeners = new Map<string, { sessionId: string; handler: RemoteHandler }>();
const remoteKeyOf = (sessionId: string, host: string, port: number) => `${sessionId}\u0000${host}:${port}`;

function ensureRemoteDispatcher(sessionId: string, client: Client) {
  const flagged = client as unknown as { __porticoRemote?: boolean };
  if (flagged.__porticoRemote) return;
  flagged.__porticoRemote = true;
  client.on("tcp connection", (info, accept, reject) => {
    const entry = remoteListeners.get(remoteKeyOf(sessionId, info.destIP, info.destPort));
    if (entry) entry.handler(info, accept, reject);
    else reject();
  });
}

export async function startTunnel(cfg: TunnelCfg): Promise<{ ok: boolean; error?: string }> {
  try {
    requireString(cfg.id, "tunnel id", 160);
    requireString(cfg.sessionId, "pane id", 160);
    requirePort(cfg.bindPort);
    if (!["remote", "dynamic", "local"].includes(cfg.type)) throw Error("Unknown tunnel type");
    if (!["127.0.0.1", "::1"].includes(cfg.bindHost || "127.0.0.1"))
      throw Error("Only loopback listeners are permitted");
    if (cfg.type !== "dynamic") {
      requireHost(cfg.destHost);
      requirePort(cfg.destPort);
    }
  } catch (e) {
    return { ok: false, error: String((e as Error).message) };
  }
  if (tunnels.has(cfg.id)) return { ok: false, error: "Tunnel id already exists" };
  const client = getSshClient(cfg.sessionId);
  if (!client) return { ok: false, error: "SSH session is not connected" };
  const t: Tunnel = {
    cfg,
    status: "starting",
    connections: 0,
    bytesIn: 0,
    bytesOut: 0,
    sockets: new Set(),
    channels: new Set(),
  };
  tunnels.set(cfg.id, t);
  emitNow();
  try {
    if (cfg.type === "local" || cfg.type === "dynamic") {
      if (!cfg.bindPort) throw new Error("Listen port is required");
      if (cfg.type === "local" && (!cfg.destHost || !cfg.destPort))
        throw new Error("Destination host/port required");
      const server = net.createServer((sock) => {
        if (t.status !== "active" || t.sockets.size >= 128) {
          sock.destroy();
          return;
        }
        if (cfg.type === "dynamic") socks5Handler(t, client, sock);
        else {
          trackSocket(t, sock);
          forwardTo(t, client, sock, cfg.destHost!, cfg.destPort!);
        }
      });
      t.server = server;
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(cfg.bindPort, cfg.bindHost || "127.0.0.1", () => resolve());
      });
      server.on("error", (e) => {
        t.status = "error";
        t.error = String(e);
        emitNow();
      });
    } else {
      // remote: key includes the owning session so equal ports on two servers never collide
      if (!cfg.destHost || !cfg.destPort) throw new Error("Destination host/port required");
      ensureRemoteDispatcher(cfg.sessionId, client);
      const bindHost = cfg.bindHost || "127.0.0.1";
      await new Promise<void>((resolve, reject) => {
        client.forwardIn(bindHost, cfg.bindPort, (err) => (err ? reject(err) : resolve()));
      });
      if (tunnels.get(cfg.id) !== t) {
        client.unforwardIn(bindHost, cfg.bindPort, () => {});
        throw Error("Tunnel stopped");
      }
      const key = remoteKeyOf(cfg.sessionId, bindHost, cfg.bindPort);
      t.remoteKey = key;
      remoteListeners.set(key, {
        sessionId: cfg.sessionId,
        handler: (_info, accept) => {
          if (t.status !== "active") {
            try {
              accept().close();
            } catch {
              /* noop */
            }
            return;
          }
          const stream = accept();
          trackChannel(t, stream);
          const local = net.connect(cfg.destPort!, cfg.destHost!);
          trackSocket(t, local);
          local.on("connect", () => bridge(t, local, stream));
          local.on("error", () => {
            try {
              stream.close();
            } catch {
              /* noop */
            }
          });
        },
      });
    }
    if (tunnels.get(cfg.id) !== t) {
      t.server?.close();
      throw Error("Tunnel stopped");
    }
    t.status = "active";
    emitNow();
    return { ok: true };
  } catch (e) {
    t.status = "error";
    t.error = String((e as Error).message || e);
    emitNow();
    return { ok: false, error: t.error };
  }
}

export function stopTunnel(id: string): { ok: boolean } {
  const t = tunnels.get(id);
  if (!t) return { ok: false };
  destroyTunnel(t);
  if (t.server) {
    try {
      t.server.close();
    } catch {
      /* noop */
    }
  }
  if (t.remoteKey) {
    const entry = remoteListeners.get(t.remoteKey);
    if (entry && entry.sessionId === t.cfg.sessionId) remoteListeners.delete(t.remoteKey);
    const client = getSshClient(t.cfg.sessionId);
    if (client) {
      try {
        client.unforwardIn(t.cfg.bindHost || "127.0.0.1", t.cfg.bindPort, () => {});
      } catch {
        /* noop */
      }
    }
  }
  t.status = "stopped";
  tunnels.delete(id);
  emitNow();
  return { ok: true };
}

export function listTunnels(): TunnelState[] {
  return snapshot();
}
export function stopTunnelsForSession(sessionId: string) {
  for (const t of [...tunnels.values()]) if (t.cfg.sessionId === sessionId) stopTunnel(t.cfg.id);
  for (const [key, entry] of [...remoteListeners])
    if (entry.sessionId === sessionId) remoteListeners.delete(key);
}
export function stopAllTunnels() {
  for (const id of [...tunnels.keys()]) stopTunnel(id);
}

onSessionClosed((sessionId) => stopTunnelsForSession(sessionId));
