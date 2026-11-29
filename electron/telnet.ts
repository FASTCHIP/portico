// Telnet engine (RFC 854 + options): raw TCP with IAC negotiation.
// Mirrors the ssh.ts API: connect/write/resize/disconnect + sender events.
import * as net from "net";
import { StringDecoder } from "string_decoder";

const IAC = 255,
  DONT = 254,
  DO = 253,
  WONT = 252,
  WILL = 251,
  SB = 250,
  SE = 240;
const OPT_ECHO = 1,
  OPT_SGA = 3,
  OPT_TTYPE = 24,
  OPT_NAWS = 31;

export interface TelnetConfig {
  host: string;
  port: number;
  username?: string;
  password?: string;
  autoLogin?: boolean;
}
interface TSession {
  sock: net.Socket;
  cfg: TelnetConfig;
  cols: number;
  rows: number;
  sentUser: boolean;
  sentPass: boolean;
  buf: Buffer;
  decoder: StringDecoder;
  prompt: string;
  partialTimer?: NodeJS.Timeout;
}

let send: (channel: string, ...args: unknown[]) => void = () => {};
export function setSender(fn: (channel: string, ...args: unknown[]) => void) {
  send = fn;
}

const sessions = new Map<string, TSession>();
const pending = new Map<string, net.Socket>();

function iac(...bytes: number[]): Buffer {
  return Buffer.from(bytes);
}

function naws(s: TSession): Buffer {
  // IAC SB NAWS <cols16> <rows16> IAC SE (values doubled if 255)
  const esc = (n: number) => (n === 255 ? [255, 255] : [n]);
  const c = s.cols,
    r = s.rows;
  return Buffer.from([
    IAC,
    SB,
    OPT_NAWS,
    (c >> 8) & 255,
    ...esc(c & 255),
    (r >> 8) & 255,
    ...esc(r & 255),
    IAC,
    SE,
  ]);
}

function negotiate(s: TSession, cmd: number, opt: number) {
  const sck = s.sock;
  if (cmd === DO) {
    if (opt === OPT_TTYPE || opt === OPT_NAWS) sck.write(iac(IAC, WILL, opt));
    else if (opt === OPT_ECHO)
      sck.write(iac(IAC, WONT, opt)); // server echoes, we don't
    else sck.write(iac(IAC, WONT, opt));
    if (opt === OPT_NAWS) sck.write(naws(s));
  } else if (cmd === WILL) {
    if (opt === OPT_ECHO || opt === OPT_SGA) sck.write(iac(IAC, DO, opt));
    else sck.write(iac(IAC, DONT, opt));
  }
  // WONT/DONT from server: no reply required
}

function subnegotiate(s: TSession, data: Buffer) {
  if (data[0] === OPT_TTYPE && data[1] === 1) {
    // TTYPE SEND -> IS "xterm-256color"
    const term = Buffer.from("xterm-256color", "ascii");
    s.sock.write(Buffer.concat([iac(IAC, SB, OPT_TTYPE, 0), term, iac(IAC, SE)]));
  }
}

/** Feed raw socket bytes through the IAC state machine; returns clean payload. */
function process(s: TSession, chunk: Buffer): Buffer {
  const out: number[] = [];
  let buf = Buffer.concat([s.buf, chunk]);
  let i = 0;
  while (i < buf.length) {
    const b = buf[i];
    if (b !== IAC) {
      out.push(b);
      i++;
      continue;
    }
    if (i + 1 >= buf.length) break; // incomplete IAC at end: keep for next chunk
    const cmd = buf[i + 1];
    if (cmd === IAC) {
      out.push(255);
      i += 2;
      continue;
    }
    if (cmd === SB) {
      const end = buf.indexOf(Buffer.from([IAC, SE]), i + 2);
      if (end === -1) break; // incomplete subnegotiation
      subnegotiate(s, buf.subarray(i + 2, end));
      i = end + 2;
      continue;
    }
    if (cmd === WILL || cmd === WONT || cmd === DO || cmd === DONT) {
      if (i + 2 >= buf.length) break;
      negotiate(s, cmd, buf[i + 2]);
      i += 3;
      continue;
    }
    // other 2-byte commands (NOP, DM, BRK, ...) — skip
    i += 2;
  }
  if (buf.length - i > 16384) {
    s.sock.destroy(Error("Telnet negotiation too large"));
    return Buffer.alloc(0);
  }
  s.buf = Buffer.from(buf.subarray(i));
  if (!s.buf.length) {
    clearTimeout(s.partialTimer);
    s.partialTimer = undefined;
  } else if (!s.partialTimer)
    s.partialTimer = setTimeout(() => s.sock.destroy(Error("Telnet negotiation timed out")), 10000);
  return Buffer.from(out);
}

/**
 * Prompt detection runs on a rolling window so a prompt split across TCP
 * chunks ("lo" + "gin: ") is still recognised exactly once.
 */
function maybeAutoLogin(s: TSession, text: string) {
  if (s.cfg.autoLogin !== true) return;
  s.prompt = (s.prompt + text).slice(-512);
  if (s.cfg.username && !s.sentUser && /login:\s*$/i.test(s.prompt)) {
    s.sentUser = true;
    s.sock.write(s.cfg.username + String.fromCharCode(13, 10));
    s.prompt = "";
    return;
  }
  if (s.cfg.password && s.sentUser && !s.sentPass && /(password|passwd):\s*$/i.test(s.prompt)) {
    s.sentPass = true;
    s.sock.write(s.cfg.password + String.fromCharCode(13, 10));
    s.cfg.password = undefined;
    s.prompt = "";
  }
}

export function telnetConnect(id: string, cfg: TelnetConfig): Promise<{ ok: boolean; error?: string }> {
  if (sessions.has(id)) return Promise.resolve({ ok: true });
  if (pending.has(id)) return Promise.resolve({ ok: false, error: "Connection already pending" });
  return new Promise((resolve) => {
    const sock = net.connect({ host: cfg.host, port: cfg.port || 23 });
    pending.set(id, sock);
    const s: TSession = {
      sock,
      cfg,
      cols: 80,
      rows: 24,
      sentUser: false,
      sentPass: false,
      buf: Buffer.alloc(0),
      decoder: new StringDecoder("utf8"),
      prompt: "",
    };
    let settled = false;
    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      if (sessions.get(id) === s) sessions.delete(id);
      if (pending.get(id) === sock) pending.delete(id);
      try {
        sock.destroy();
      } catch {
        /* noop */
      }
      resolve({ ok: false, error: msg });
    };
    sock.setTimeout(15000, () => fail("connection timed out"));
    sock.on("error", (e) => {
      if (!settled) fail(String(e.message || e));
      else if (sessions.get(id) === s) send("telnet:exit", id, -1, String(e.message || e));
    });
    sock.on("connect", () => {
      if (pending.get(id) !== sock) {
        fail("Connection cancelled");
        return;
      }
      settled = true;
      pending.delete(id);
      sock.setTimeout(0);
      sessions.set(id, s);
      // proactive option offers like most clients
      sock.write(iac(IAC, WILL, OPT_TTYPE));
      sock.write(iac(IAC, WILL, OPT_NAWS));
      sock.write(iac(IAC, DO, OPT_SGA));
      send("telnet:connected", id, `${cfg.host}:${cfg.port || 23}`);
      resolve({ ok: true });
    });
    sock.on("data", (chunk: Buffer) => {
      const clean = process(s, chunk);
      if (!clean.length) return;
      const text = s.decoder.write(clean);
      if (!text) return;
      send("telnet:data", id, text);
      maybeAutoLogin(s, text);
    });
    sock.on("close", () => {
      clearTimeout(s.partialTimer);
      if (pending.get(id) === sock) pending.delete(id);
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: "Connection closed" });
        return;
      }
      const s2 = sessions.get(id);
      if (s2 === s) {
        const tail = s2.decoder.end();
        if (tail) send("telnet:data", id, tail);
        sessions.delete(id);
        send("telnet:exit", id, 0);
      }
    });
  });
}

export function telnetWrite(id: string, data: string) {
  const s = sessions.get(id);
  if (!s) return;
  const cr = String.fromCharCode(13),
    lf = String.fromCharCode(10);
  s.sock.write(data.replace(new RegExp(cr + "(?!" + lf + ")", "g"), cr + lf));
}

export function telnetResize(id: string, cols: number, rows: number) {
  const s = sessions.get(id);
  if (!s) return;
  s.cols = cols;
  s.rows = rows;
  s.sock.write(naws(s));
}

export function telnetDisconnect(id: string) {
  const p = pending.get(id);
  if (p) {
    try {
      p.destroy();
    } catch {
      /* noop */
    }
    pending.delete(id);
  }
  const s = sessions.get(id);
  sessions.delete(id);
  try {
    s?.sock.destroy();
  } catch {
    /* noop */
  }
}

export function telnetDisconnectAll() {
  for (const id of [...new Set([...sessions.keys(), ...pending.keys()])]) telnetDisconnect(id);
}
export function isTelnetConnected(id: string): boolean {
  return sessions.has(id);
}
