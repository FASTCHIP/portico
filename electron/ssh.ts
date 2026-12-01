import { Client, type ClientChannel, type ConnectConfig } from "ssh2";
import { StringDecoder } from "string_decoder";
import { channelOpen, watchChannel } from "./sftpChannel";
import { createHash, randomUUID } from "crypto";
import { pipeline } from "node:stream/promises";
import { isSafeRemoteSegment, requireFileName } from "./security/validate";
import * as fs from "fs";
import * as path from "path";
import { app } from "electron";

export interface SshTarget {
  host: string;
  port: number;
  username: string;
  auth: "password" | "key" | "agent";
  password?: string;
  privateKeyPath?: string;
  passphrase?: string;
}
export interface SshConfig extends SshTarget {
  jump?: SshTarget | null;
  x11?: boolean;
  compression?: boolean;
}

interface Session {
  client: Client;
  jumpClient?: Client;
  stream?: ClientChannel;
  sftp?: import("ssh2").SFTPWrapper;
  sftpPending?:Promise<import("ssh2").SFTPWrapper>;
  out: StringDecoder;
  err: StringDecoder;
  released: boolean;
}

const sessions = new Map<string, Session>();
type Attempt = { id: string; abort: AbortController; clients: Set<Client> };
const connecting = new Map<string, Attempt>();
export type Challenge = { peer: string; prompts: { prompt: string; echo: boolean }[] };
type Ask = (c: Challenge, signal: AbortSignal) => Promise<string[] | null>;
let ask: Ask = async () => null;
export function setChallengePolicy(fn: Ask) {
  ask = fn;
}

const closeHooks: ((id: string) => void)[] = [];
let send: (channel: string, ...args: unknown[]) => void = () => {};
export function setSender(fn: typeof send) {
  send = fn;
}

// ---- host keys: deny unknown unless the user confirms ----
export interface HostKeyInfo {
  host: string;
  port: number;
  fingerprint: string;
  firstUse: boolean;
}
type HostKeyPolicy = (info: HostKeyInfo) => boolean;
let hostKeyPolicy: HostKeyPolicy = () => false;
export function setHostKeyPolicy(fn: HostKeyPolicy) {
  hostKeyPolicy = fn;
}

function knownHostsPath() {
  return path.join(app.getPath("userData"), "known_hosts.json");
}
function loadKnown(): Record<string, string> {
  try {
    const v = JSON.parse(fs.readFileSync(knownHostsPath(), "utf8"));
    if (
      !v ||
      typeof v !== "object" ||
      Array.isArray(v) ||
      !Object.values(v).every((k) => typeof k === "string")
    )
      throw Error("Invalid known hosts");
    return v;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw Error("Cannot read trusted SSH host keys");
  }
}
function saveKnown(k: Record<string, string>) {
  const file = knownHostsPath(),
    tmp = file + "." + randomUUID() + ".tmp";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(tmp, JSON.stringify(k, null, 2), { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
function fingerprint(key: Buffer): string {
  return "SHA256:" + createHash("sha256").update(key).digest("base64").replace(/=+$/, "");
}

// Agent connections can match a human-pinned key, never prompt for or replace it.
export function matchesPinnedKey(host: string, port: number, key: Buffer): boolean {
  try { return loadKnown()[`${host}:${port}`] === key.toString("base64"); } catch { return false; }
}
function hostKeyChecker(host: string, port: number, key: Buffer): boolean {
  let known: Record<string, string>;
  try {
    known = loadKnown();
  } catch {
    return false;
  }
  const id = `${host}:${port}`;
  const raw = key.toString("base64");
  if (known[id]) return known[id] === raw;
  const shown = fingerprint(key);
  if (!hostKeyPolicy({ host, port, fingerprint: shown, firstUse: true })) return false;
  known[id] = raw;
  try {
    saveKnown(known);
  } catch {
    return false;
  }
  send("ssh:hostkey-new", id, shown);
  return true;
}

function connectConfig(t: SshTarget): ConnectConfig {
  const cfg: ConnectConfig = {
    host: t.host,
    port: t.port || 22,
    username: t.username,
    readyTimeout: 20000,
    keepaliveInterval: 15000,
    tryKeyboard: true,
    hostVerifier: ((key: Buffer) => hostKeyChecker(t.host, t.port || 22, key)) as unknown as (
      key: Buffer,
    ) => boolean,
  };
  if (t.auth === "password") cfg.password = t.password;
  else if (t.auth === "key") {
    if (!t.privateKeyPath) throw new Error("Private key path is empty");
    cfg.privateKey = fs.readFileSync(
      t.privateKeyPath.replace(/^~($|\/|\\)/, `${process.env.HOME || process.env.USERPROFILE}$1`),
    );
    if (t.passphrase) cfg.passphrase = t.passphrase;
  } else if (t.auth === "agent") {
    cfg.agent = process.env.SSH_AUTH_SOCK || (process.platform === "win32" ? "pageant" : undefined);
  }
  return cfg;
}

function assertLive(a: Attempt) {
  if (a.abort.signal.aborted || connecting.get(a.id) !== a) throw Error("Connection cancelled");
}
function stage<T>(a: Attempt, start: (done: (e: Error | null, value?: T) => void) => void): Promise<T> {
  assertLive(a);
  return new Promise((res, rej) => {
    let settled = false;
    const done = (err: Error | null, v?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      a.abort.signal.removeEventListener("abort", cancel);
      err ? rej(err) : res(v!);
    };
    const cancel = () => done(Error("Connection cancelled"));
    const timer = setTimeout(() => done(Error("SSH stage timed out")), 90000);
    a.abort.signal.addEventListener("abort", cancel, { once: true });
    try {
      start(done);
    } catch (e) {
      done(e as Error);
    }
  });
}
async function connectClient(a: Attempt, t: SshTarget, sock?: ClientChannel) {
  assertLive(a);
  const c = new Client();
  a.clients.add(c);
  c.on("error", () => {}); // pending and established stages have their own lifecycle handlers
  await stage<void>(a, (done) => {
    c.once("ready", () => done(null));
    c.once("error", (e) => done(e));
    c.once("close", () => {
      done(Error("SSH connection closed"));
      if (connecting.get(a.id) === a) a.abort.abort();
    });
    c.on("keyboard-interactive", async (_name, _instructions, _lang, prompts, finish) => {
      if (a.abort.signal.aborted || prompts.length > 8) return finish([]);
      if (!prompts.length) return finish([]);
      try {
        const answers = await ask(
          {
            peer: `${t.username}@${t.host}:${t.port}`,
            prompts: prompts.map((p) => ({ prompt: String(p.prompt).slice(0, 256), echo: !!p.echo })),
          },
          a.abort.signal,
        );
        if (!answers || a.abort.signal.aborted) {
          a.abort.abort();
          return finish([]);
        }
        finish(answers);
      } catch {
        a.abort.abort();
        finish([]);
      }
    });
    const cc = connectConfig(t);
    if (sock) {
      cc.sock = sock;
      delete cc.host;
      delete cc.port;
    }
    c.connect(cc);
  });
  assertLive(a);
  return c;
}
function dispose(id: string, s: Session, code: number, msg?: string) {
  if (s.released || sessions.get(id) !== s) return;
  s.released = true;
  // Notify tunnel owners while the owning client is still available.
  for (const fn of closeHooks) {
    try {
      fn(id);
    } catch {}
  }
  sessions.delete(id);
  try {
    s.stream?.close();
  } catch {}
  try {
    s.client.end();
  } catch {}
  try {
    s.jumpClient?.end();
  } catch {}
  const tail = s.out.end() + s.err.end();
  if (tail) send("ssh:data", id, tail);
  send("ssh:exit", id, code, msg);
}
export async function sshConnect(id: string, cfg: SshConfig): Promise<{ ok: boolean }> {
  if (sessions.has(id)) return { ok: true };
  if (connecting.has(id)) throw Error("Connection already pending");
  const a: Attempt = { id, abort: new AbortController(), clients: new Set() };
  connecting.set(id, a);
  try {
    let jumpClient: Client | undefined, sock: ClientChannel | undefined;
    if (cfg.jump) {
      jumpClient = await connectClient(a, cfg.jump);
      assertLive(a);
      sock = await stage<ClientChannel>(a, (done) =>
        jumpClient!.forwardOut("127.0.0.1", 0, cfg.host, cfg.port || 22, (e, ch) => {
          if (a.abort.signal.aborted) {
            ch?.destroy();
            return;
          }
          done(e ?? null, ch);
        }),
      );
    }
    assertLive(a);
    const client = await connectClient(a, cfg, sock);
    assertLive(a);
    const stream = await stage<ClientChannel>(a, (done) =>
      client.shell({ term: "xterm-256color", cols: 80, rows: 24 }, (e, ch) => {
        if (a.abort.signal.aborted) {
          ch?.destroy();
          return;
        }
        done(e ?? null, ch);
      }),
    );
    assertLive(a);
    const sess: Session = {
      client,
      jumpClient,
      stream,
      out: new StringDecoder("utf8"),
      err: new StringDecoder("utf8"),
      released: false,
    };
    sessions.set(id, sess);
    const closed = (e?: Error) => dispose(id, sess, e ? -1 : 0, e?.message);
    for (const c of a.clients) {
      c.on("error", closed);
      c.once("close", () => closed());
    }
    stream.on("data", (d: Buffer) => {
      if (!sess.released) {
        const text = sess.out.write(d);
        if (text) send("ssh:data", id, text);
      }
    });
    stream.stderr.on("data", (d: Buffer) => {
      if (!sess.released) {
        const text = sess.err.write(d);
        if (text) send("ssh:data", id, text);
      }
    });
    stream.on("error", closed);
    stream.once("close", () => closed());
    send("ssh:connected", id, `${cfg.username}@${cfg.host}`);
    return { ok: true };
  } catch (e) {
    a.abort.abort();
    for (const c of a.clients) {
      try {
        c.destroy();
      } catch {}
    }
    throw e;
  } finally {
    if (connecting.get(id) === a) connecting.delete(id);
  }
}

export function sshWrite(id: string, data: string) {
  sessions.get(id)?.stream?.write(data);
}
export function getSshClient(id: string): Client | undefined {
  return sessions.get(id)?.client;
}
export function isSshConnected(id: string): boolean {
  return sessions.has(id);
}
export function onSessionClosed(fn: (id: string) => void) {
  closeHooks.push(fn);
}
export function sshResize(id: string, cols: number, rows: number) {
  sessions.get(id)?.stream?.setWindow(rows, cols, 0, 0);
}
export function sshDisconnect(id: string) {
  const a = connecting.get(id);
  if (a) {
    connecting.delete(id);
    a.abort.abort();
    for (const c of a.clients) {
      try {
        c.destroy();
      } catch {}
    }
  }
  const s = sessions.get(id);
  if (s) dispose(id, s, 0);
}
export function sshDisconnectAll() {
  for (const id of [...new Set([...sessions.keys(), ...connecting.keys()])]) sshDisconnect(id);
}

// ---- SFTP ----
export async function getSftp(id: string): Promise<import("ssh2").SFTPWrapper> {
  const s = sessions.get(id);
  if (!s) throw new Error("SSH session not connected");
  if (s.sftp && channelOpen(s.sftp)) return s.sftp;
  if(s.sftpPending)return s.sftpPending;
  const pending=new Promise<import('ssh2').SFTPWrapper>((resolve,reject)=>s.client.sftp((err,wrapper)=>err?reject(err):resolve(wrapper))).then(wrapper=>{
    watchChannel(wrapper,()=>{if(s.sftp===wrapper)s.sftp=undefined});
    if(s.released||sessions.get(id)!==s||!channelOpen(wrapper)){if(channelOpen(wrapper))wrapper.end();throw Error('SSH session not connected')}
    s.sftp=wrapper;return wrapper;
  });
  s.sftpPending=pending;
  try{return await pending}finally{if(s.sftpPending===pending)s.sftpPending=undefined}
}

export interface SftpEntry {
  name: string;
  isDir: boolean;
  size: number;
  mtime: number;
  mode: number;
  longname: string;
}

export async function sftpList(
  id: string,
  remotePath: string,
): Promise<{ path: string; entries: SftpEntry[] }> {
  const sftp = await getSftp(id);
  const p = remotePath || ".";
  const real = await new Promise<string>((res, rej) => sftp.realpath(p, (e, r) => (e ? rej(e) : res(r))));
  const list = await new Promise<import("ssh2").FileEntry[]>((res, rej) =>
    sftp.readdir(real, (e, l) => (e ? rej(e) : res(l as import("ssh2").FileEntry[]))),
  );
  const entries: SftpEntry[] = list
    .filter((f) => isSafeRemoteSegment(f.filename))
    .map((f) => ({
      name: f.filename,
      isDir: (f.attrs.mode & 0o170000) === 0o040000,
      size: f.attrs.size,
      mtime: f.attrs.mtime,
      mode: f.attrs.mode,
      longname: f.longname,
    }))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  return { path: real, entries };
}

// Only main-selected directories/paths enter these functions. Stage data, then publish.
export async function sftpDownload(id: string, remote: string, dir: string, name: string) {
  const sftp = await getSftp(id);
  const root = await fs.promises.realpath(dir);
  name = requireFileName(name);
  if (
    process.platform === "win32" &&
    (/[<>:"|?*]|[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))
  )
    throw Error("Invalid Windows file name");
  const tmp = path.join(root, ".portico-" + randomUUID() + ".part");
  const handle = await fs.promises.open(tmp, "wx", 0o600);
  try {
    await pipeline(sftp.createReadStream(remote), handle.createWriteStream());
    const bytes = (await fs.promises.stat(tmp)).size;
    const { name: stem, ext } = path.parse(name);
    for (let i = 0; i < 1000; i++) {
      const target = path.join(root, i ? `${stem} (${i})${ext}` : name);
      try {
        try {
          await fs.promises.link(tmp, target);
        } catch (e) {
          if (!["ENOTSUP", "EOPNOTSUPP", "EPERM", "EXDEV"].includes((e as NodeJS.ErrnoException).code ?? ""))
            throw e;
          await fs.promises.copyFile(tmp, target, fs.constants.COPYFILE_EXCL);
        }
        return { bytes, path: target };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
    }
    throw Error("No unused download name");
  } finally {
    await handle.close();
    await fs.promises.rm(tmp, { force: true });
  }
}
export async function sftpUpload(
  id: string,
  local: string,
  dir: string,
  replace: (name: string) => Promise<boolean>,
) {
  const sftp = await getSftp(id),
    name = requireFileName(path.basename(local)),
    remote = path.posix.join(dir, name),
    tmp = path.posix.join(dir, ".portico-" + randomUUID() + ".part");
  const exists = await new Promise<boolean>((ok, no) =>
    sftp.lstat(remote, (e, a) => {
      if (!e) {
        if (!a.isFile()) return no(Error("Destination is not a regular file"));
        return ok(true);
      }
      if (Number((e as NodeJS.ErrnoException).code) === 2) return ok(false);
      no(e);
    }),
  );
  if (exists && !(await replace(name))) return { canceled: true };
  const fh = await fs.promises.open(local, "r");
  let opened = false;
  let published = false;
  try {
    if (!(await fh.stat()).isFile()) throw Error("Select a regular file");
    const ws = sftp.createWriteStream(tmp, { flags: "wx", mode: 0o600 });
    ws.once("open", () => {
      opened = true;
    });
    const rs = fh.createReadStream();
    await pipeline(rs, ws);
    await new Promise<void>((ok, no) => {
      const done = (e?: Error | null) => (e ? no(e) : ok());
      if (exists) sftp.ext_openssh_rename(tmp, remote, done);
      else sftp.rename(tmp, remote, done);
    });
    published = true;
    return { bytes: rs.bytesRead, name };
  } finally {
    await fh.close();
    if (opened && !published) await new Promise<void>((ok) => sftp.unlink(tmp, () => ok()));
  }
}
