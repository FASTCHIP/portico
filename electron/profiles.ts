// This module is main-process only. No method returning resolved credentials is exposed to IPC.
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { safeStorage } from "electron";
import { requireHost, requireString, requireUserName, requirePort } from "./security/validate";
import {
  relocateTree,
  renameTreeNode,
  deleteTreeNodes,
  duplicateTreeNodes,
  folderPaths,
  folderPath,
} from "../src/sessionTreeModel";
import type { SavedSession, SshTarget, SshConfig } from "../src/store";
type Field = "password" | "passphrase";
type Box = { v: 1; data: string };
type Fields = Partial<Record<Field, Box>>;
type Row = { meta: SavedSession; secrets: { target: Fields; jump: Fields; sudo?: Box } };
type Macro = { id: string; name: string; box: Box };
type Account = {id:string;name:string;username:string;box:Box};
type DB = { accounts?:Account[]; version: 1; legacy: (string | null)[]; rows: Row[]; folders: string[]; macros: Macro[] };
const fields: Field[] = ["password", "passphrase"];
const text = (v: unknown, label: string, limit = 4096) => requireString(v, label, limit);
const idOf = (v: unknown) => {
  const id = text(v, "id", 160);
  if (!/^[\w.:-]+$/.test(id)) throw Error("Invalid identifier");
  return id;
};
const list = (v: unknown, limit = 25000): any[] => {
  if (!Array.isArray(v) || v.length > limit) throw Error("Invalid profile list");
  return v;
};
const folder = (v: unknown) => folderPath(text(v ?? "", "folder", 2048));
function target(v: any): SshTarget {
  if (!v || !["password", "key", "agent"].includes(v.auth)) throw Error("Invalid authentication method");
  return {
    host: requireHost(v.host),
    port: requirePort(v.port),
    username: requireUserName(v.username),
    auth: v.auth,
    ...(v.auth === "key" && v.privateKeyPath ? { privateKeyPath: text(v.privateKeyPath, "key path") } : {}),
  };
}
function metadata(v: any): SavedSession {
  if (!v || !["ssh", "rdp", "telnet"].includes(v.protocol)) throw Error("Invalid session protocol");
  const cfg: SshConfig = {
    ...target(v.cfg),
    jump: v.protocol === "ssh" && v.cfg.jump ? target(v.cfg.jump) : null,
  };
  if(v.protocol==='rdp'){const quality=v.cfg.rdpQuality??'auto';if(!['auto','slow','normal','lan'].includes(quality))throw Error('Invalid RDP quality');cfg.rdpQuality=quality;cfg.rdpCardLogin=v.cfg.rdpCardLogin===true;cfg.rdpCards=v.cfg.rdpCards===true;const size=v.cfg.rdpSize??'1280x720';if(!['1024x768','1280x720','1600x900','1920x1080','2560x1440'].includes(size))throw Error('Invalid RDP resolution');cfg.rdpSize=size;cfg.rdpFit=v.cfg.rdpFit!==false;}
  if (v.protocol === "telnet") cfg.autoLogin = v.cfg.autoLogin === true;
  return {
    id: idOf(v.id),
    name: text(v.name, "name", 1024),
    protocol: v.protocol,
    cfg,
    ...(v.folder ? { folder: folder(v.folder) } : {}),
  };
}
const ident = (t: SshTarget | null | undefined) =>
  t ? [t.host, t.port, t.username, t.auth, t.privateKeyPath ?? ""] : null;
const sameDestination = (a: SavedSession, b: SavedSession) =>
  a.protocol === b.protocol &&
  JSON.stringify([ident(a.cfg), ident(a.cfg.jump)]) === JSON.stringify([ident(b.cfg), ident(b.cfg.jump)]);
const dedup = (s: SavedSession) =>
  JSON.stringify([s.name, s.protocol, s.cfg.host, s.cfg.port, s.cfg.username, s.folder ?? ""]);
export interface Cipher {
  seal(s: string): Promise<Box>;
  open(b: Box): Promise<string>;
}
const linuxStore = () => {
  // The synchronous backend identity can be attested on Linux; do not use an unidentified fallback provider.
  if (
    !safeStorage.isEncryptionAvailable() ||
    !["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"].includes(safeStorage.getSelectedStorageBackend())
  )
    throw Error("No verified Linux secret store; no credentials written");
};
export const systemCipher: Cipher = {
  async seal(s) {
    let encrypted: Buffer;
    if (process.platform === "linux") {
      linuxStore();
      encrypted = safeStorage.encryptString(s);
    } else {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error("OS credential storage unavailable");
      encrypted = await safeStorage.encryptStringAsync(s);
    }
    return { v: 1, data: encrypted.toString("base64") };
  },
  async open(b) {
    if (!b || b.v !== 1 || typeof b.data !== "string" || !b.data) throw Error("Invalid credential envelope");
    const bytes = Buffer.from(b.data, "base64");
    if (process.platform === "linux") {
      linuxStore();
      return safeStorage.decryptString(bytes);
    }
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error("OS credential storage unavailable");
    const r = await safeStorage.decryptStringAsync(bytes);
    if (typeof r.result !== "string") throw Error("Credential could not be unlocked");
    return r.result;
  },
};
export class Profiles {
  private committed = new Set<() => void>();
  onCommit(cb: () => void) {
    this.committed.add(cb);
    return () => this.committed.delete(cb);
  }
  agentStamp(id: string): string | undefined {
    const r = this.current().rows.find((x) => x.meta.id === id);
    if (
      !r ||
      r.meta.protocol !== "ssh" ||
      r.meta.cfg.auth !== "password" ||
      !r.secrets.target.password ||
      (r.meta.cfg.jump && (r.meta.cfg.jump.auth !== "password" || !r.secrets.jump.password))
    )
      return;
    return createHash("sha256").update(JSON.stringify(r)).digest("hex");
  }
  hasSudoCredential(id: string) {
    return !!this.current().rows.find((x) => x.meta.id === id)?.secrets.sudo;
  }
  async setSudoCredential(id: string, value: string) {
    if (!this.agentStamp(id)) throw Error("Unavailable SSH profile");
    if (typeof value !== "string" || Buffer.byteLength(value) > 480 || /[\x00\r\n]/.test(value))
      throw Error("Invalid sudo credential");
    const db = this.current(),
      box = value ? await this.cipher.seal(value) : undefined;
    this.commit({
      ...db,
      rows: db.rows.map((r) => (r.meta.id === id ? { ...r, secrets: { ...r.secrets, sudo: box } } : r)),
    });
  }
  async sudoInput(id: string, stamp: string, separate: boolean) {
    if (this.agentStamp(id) !== stamp) throw Error("Profile changed");
    const s = this.current().rows.find((x) => x.meta.id === id)!.secrets,
      box = separate ? s.sudo : s.target.password;
    if (!box) throw Error("Credential unavailable");
    return this.cipher.open(box);
  }
  private db?: DB;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private file: string,
    private cipher: Cipher = systemCipher,
  ) {}
  run<T>(fn: () => Promise<T> | T): Promise<T> {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  }
  private current() {
    if (!this.db) throw Error("Profiles are not ready");
    return this.db;
  }
  private commit(db: DB) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + "." + randomUUID() + ".tmp";
    let fd: number | undefined;
    try {
      fd = fs.openSync(tmp, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(db));
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(tmp, this.file);
      this.db = db;
      for (const cb of this.committed) {
        try {
          cb();
        } catch {
          /* observer must not undo a successful save */
        }
      }
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      fs.rmSync(tmp, { force: true });
    }
  }
  private async row(v: any, old?: Row, legacy = false): Promise<Row> {
    const meta = metadata(v),
      keep = old && sameDestination(meta, old.meta);
    if(meta.protocol==='rdp'&&meta.cfg.rdpCardLogin&&(v.cfg.password||v.cfg.passphrase||v.accountPick||v.accountCreate))throw Error('PIN не сохраняется в профиле смарт-карты');
    if(meta.protocol==='rdp'&&meta.cfg.rdpCardLogin)return {meta,secrets:{target:{},jump:{}}};
    const secrets: Row["secrets"] = {
      target: {},
      jump: {},
      ...(keep && old.secrets.sudo ? { sudo: old.secrets.sudo } : {}),
    };
    for (const side of ["target", "jump"] as const) {
      const src = side === "jump" ? v.cfg.jump : v.cfg;
      const t = side === "jump" ? meta.cfg.jump : meta.cfg;
      if (!src || !t) continue;
      for (const k of fields) {
        const value = src[k];
        if (value === undefined) {
          if (keep && old.secrets[side][k]) secrets[side][k] = old.secrets[side][k];
          continue;
        }
        if (value === "") continue;
        let p = text(value, "credential", 65536);
        if (legacy && /^enc[12]:/.test(p)) p = await this.cipher.open({ v: 1, data: p.slice(5) }); // only the legacy reader interprets string prefixes
        secrets[side][k] = await this.cipher.seal(p);
      }
    }
    return { meta, secrets };
  }
  private view(row: Row) {
    const m = metadata(row.meta);
    for (const side of ["target", "jump"] as const) {
      const t = side === "jump" ? m.cfg.jump : m.cfg;
      if (!t) continue;
      t.hasPassword = !!row.secrets[side].password;
      t.hasPassphrase = !!row.secrets[side].passphrase;
    }
    return m;
  }
  snapshot() {
    const db = this.current();
    return {
      sessions: db.rows.map((r) => this.view(r)),
      extraFolders: [...db.folders],
      macros: db.macros.map(({ id, name }) => ({ id, name })),
    };
  }
  async init(legacy: { sessions: string | null; folders: string | null; macros: string | null }) {
    const vals = [legacy.sessions, legacy.folders, legacy.macros];
    if (vals.some((v) => v !== null && (typeof v !== "string" || v.length > 32 * 1024 * 1024)))
      throw Error("Invalid legacy storage");
    const digest = vals.map((v) => (v === null ? null : createHash("sha256").update(v).digest("hex")));
    if (!this.db && fs.existsSync(this.file)) {
      const db = JSON.parse(fs.readFileSync(this.file, "utf8")) as DB;
      if (db.version !== 1 || !Array.isArray(db.legacy) || db.legacy.length !== 3)
        throw Error("Unrecognized profile store; original file kept");
      const ids = new Set<string>();
      for (const r of list(db.rows)) {
        r.meta = metadata(r.meta);
        if (ids.has(r.meta.id) || !r.secrets?.target || !r.secrets?.jump)
          throw Error("Invalid stored profile");
        ids.add(r.meta.id);
      }
      db.folders = list(db.folders).map(folder);
      for (const macro of list(db.macros)) { idOf(macro.id); text(macro.name, "macro name", 1024); }
      for (const account of list(db.accounts ?? [])) {
        idOf(account.id); text(account.name, "account name", 160); requireUserName(account.username);
      }
      this.db = db;
    }
    if (!this.db) {
      const [ss, ff, mm] = vals.map((v) => (v === null ? [] : list(JSON.parse(v))));
      const rows: Row[] = [],
        macros: Macro[] = [];
      const ids = new Set<string>();
      for (const s of ss) {
        const r = await this.row(s, undefined, true);
        if (ids.has(r.meta.id)) throw Error("Duplicate legacy profile ID; source kept");
        ids.add(r.meta.id);
        rows.push(r);
      }
      for (const m of mm)
        macros.push({
          id: idOf(m.id),
          name: text(m.name, "macro name", 1024),
          box: await this.cipher.seal(text(m.data, "macro", 1024 * 1024)),
        });
      this.commit({ version: 1, legacy: digest, rows, folders: ff.map(folder), macros });
    } else if (digest.some((v, i) => v !== null && v !== this.db!.legacy[i]))
      throw Error("Legacy data differs from the migrated profile; both copies kept");
    return { ...this.snapshot(), migrated: true };
  }
  accountList(){return (this.current().accounts??[]).map(({id,name,username})=>({id,name,username}));}
  private accountName(raw:unknown, entries:Account[]){const name=text(raw,'account name',160).trim();if(!name||entries.some(a=>a.name.toLowerCase()===name.toLowerCase()))throw Error('Название пусто или уже занято');return name;}
  async newAccount(raw:unknown,user:unknown,pw:unknown){const db=this.current(),entries=db.accounts??[];const name=this.accountName(raw,entries),username=requireUserName(user),secret=text(pw,'password',65536);if(!username.trim()||!secret)throw Error('Введите логин и пароль');this.commit({...db,accounts:[...entries,{id:randomUUID(),name,username,box:await this.cipher.seal(secret)}]});return this.accountList();}
  async editAccount(id:unknown,raw:unknown,user:unknown,pw:unknown){const db=this.current(),all=db.accounts??[],old=all.find(a=>a.id===idOf(id));if(!old)throw Error('Запись не найдена');const name=this.accountName(raw,all.filter(a=>a!==old)),username=requireUserName(user),secret=text(pw,'password',65536);if(!username.trim()||(!secret&&username!==old.username))throw Error('При изменении логина введите пароль');const box=secret?await this.cipher.seal(secret):old.box;this.commit({...db,accounts:all.map(a=>a===old?{...a,name,username,box}:a)});return this.accountList();}
  promoteAccount(id:unknown,raw:unknown){const db=this.current(),all=db.accounts??[],row=db.rows.find(r=>r.meta.id===idOf(id));if(!row||!['ssh','rdp'].includes(row.meta.protocol)||row.meta.cfg.auth!=='password'||!row.secrets.target.password)throw Error('В подключении нет сохранённого пароля');const name=this.accountName(raw,all);this.commit({...db,accounts:[...all,{id:randomUUID(),name,username:row.meta.cfg.username,box:structuredClone(row.secrets.target.password)}]});return this.accountList();}
  removeAccount(id:unknown){const db=this.current();this.commit({...db,accounts:(db.accounts??[]).filter(a=>a.id!==idOf(id))});return this.accountList();}
  // Main-only ticket for storing a one-time password after the real RDP client reports successful sign-in.
  rdpLoginStamp(id: unknown) {
    const row = this.current().rows.find(r => r.meta.id === idOf(id));
    if (!row || row.meta.protocol !== 'rdp' || row.meta.cfg.rdpCardLogin || !row.meta.cfg.username.trim()) return;
    return createHash('sha256').update(JSON.stringify(row)).digest('hex');
  }
  async rememberRdpLogin(id: unknown, stamp: string, secret: Buffer, alias: string | undefined, stillLive: () => boolean) {
    if (!stamp || !stillLive() || this.rdpLoginStamp(id) !== stamp || !secret.length || secret.length > 262144)
      throw Error('Подключение изменилось или уже закрыто. Пароль не сохранён.');
    const db = this.current(), old = db.rows.find(r => r.meta.id === id)!, entries = db.accounts ?? [];
    const name = alias === undefined ? undefined : this.accountName(alias, entries);
    const box = await this.cipher.seal(secret.toString('utf8'));
    if (!stillLive() || this.rdpLoginStamp(id) !== stamp) throw Error('Подключение изменилось или уже закрыто. Пароль не сохранён.');
    this.commit({...db, rows: db.rows.map(r => r !== old ? r : {...r, secrets: {...r.secrets, target: {...r.secrets.target, password: box}}}),
      accounts: name === undefined ? db.accounts : [...entries,{id:randomUUID(),name,username:old.meta.cfg.username,box:structuredClone(box)}]});
  }
  async save(v: any) {
    const db = this.current(),
      old = db.rows.find((r) => r.meta.id === v.id);
    const entries=db.accounts??[];
    if((v.accountPick || v.accountCreate) && (!['ssh','rdp'].includes(v.protocol)||v.cfg?.auth!=='password'||(v.accountPick&&v.accountCreate)))throw Error('Выберите подключение SSH или RDP с паролем');
    const picked=v.accountPick?entries.find(a=>a.id===idOf(v.accountPick)):undefined;
    if(v.accountPick&&(!picked||picked.username!==v.cfg.username))throw Error('Учетная запись изменилась');
    const row=await this.row(picked?{...v,cfg:{...v.cfg,password:''}}:v,old);
    if(picked)row.secrets.target.password=structuredClone(picked.box);
    let accounts=db.accounts;
    if(v.accountCreate){const name=this.accountName(v.accountCreate,entries),box=row.secrets.target.password;if(!box||!row.meta.cfg.username.trim())throw Error('Нужны логин и сохранённый пароль');accounts=[...entries,{id:randomUUID(),name,username:row.meta.cfg.username,box:structuredClone(box)}];}
    const rows = old ? db.rows.map((r) => (r === old ? row : r)) : [...db.rows, row];
    this.commit({ ...db, accounts, rows });
    return this.snapshot();
  }
  tree(op: string, a: any, b?: any) {
    const db = this.current(),
      byId = new Map(db.rows.map((r) => [r.meta.id, r]));
    const data = { sessions: db.rows.map((r) => r.meta), extraFolders: db.folders };
    let next = data,
      keys: string[] = [];
    const copies = new Map<string, Row>();
    switch (op) {
      case "folder":
        next = {
          ...data,
          extraFolders: folderPaths({ ...data, extraFolders: [...data.extraFolders, folder(a)] }),
        };
        break;
      case "move":
        next = relocateTree(
          data,
          list(a).map((k) => text(k, "tree key")),
          folder(b),
        );
        break;
      case "rename":
        next = renameTreeNode(data, text(a, "tree key"), text(b, "name", 1024));
        break;
      case "delete":
        next = deleteTreeNodes(
          data,
          list(a).map((k) => text(k, "tree key")),
        );
        break;
      case "duplicate": {
        const r = duplicateTreeNodes(
          data,
          list(a).map((k) => text(k, "tree key")),
          (source) => {
            const id = "sess-" + randomUUID();
            copies.set(id, byId.get(source)!);
            return id;
          },
        );
        next = r.data;
        keys = r.keys;
        break;
      }
      default:
        throw Error("Invalid tree operation");
    }
    const rows = next.sessions.map((meta) => {
      const old = byId.get(meta.id) ?? copies.get(meta.id);
      if (!old) throw Error("Unknown profile");
      return { ...old, meta };
    });
    this.commit({ ...db, rows, folders: next.extraFolders });
    return { ...this.snapshot(), keys };
  }
  private async resolve(row: Row) {
    const m = metadata(row.meta);
    for (const side of ["target", "jump"] as const) {
      const t = side === "jump" ? m.cfg.jump : m.cfg;
      if (!t) continue;
      for (const k of fields) {
        const needed =
          m.protocol === "ssh"
            ? t.auth === "key"
              ? k === "passphrase"
              : t.auth === "password" && k === "password"
            : (m.protocol === "rdp" || (m.protocol === "telnet" && m.cfg.autoLogin)) && k === "password";
        const box = row.secrets[side][k];
        if (box && needed) t[k] = await this.cipher.open(box);
      }
    }
    return m;
  }
  async forConnection(id: unknown, protocol: SavedSession["protocol"]) {
    const row = this.current().rows.find((r) => r.meta.id === idOf(id));
    if (!row || row.meta.protocol !== protocol) throw Error("Unknown profile or wrong protocol");
    return (await this.resolve(row)).cfg;
  }
  // Metadata only, even when the OS vault is unavailable. No secret-mode overload.
  exportData() {
    const db = this.current();
    return {
      format: "portico-sessions-v1",
      folders: db.folders.map(folder),
      sessions: db.rows.map((r) => metadata(r.meta)),
    };
  }
  previewImport(rows: any[]) {
    return list(rows).map((v) => metadata(v));
  }
  async importRows(rows: any[], folders: unknown[] = []) {
    const db = this.current(),
      seen = new Set(db.rows.map((r) => dedup(r.meta))),
      out = [...db.rows];
    let added = 0;
    for (const v of list(rows)) {
      const draft = { ...v, id: "sess-" + randomUUID() };
      const key = dedup(metadata(draft));
      if (seen.has(key)) continue;
      out.push(await this.row(draft));
      seen.add(key);
      added++;
    }
    this.commit({ ...db, rows: out, folders: [...new Set([...db.folders, ...list(folders).map(folder)])] });
    return { ...this.snapshot(), added };
  }
  async saveMacro(name: unknown, data: unknown) {
    const db = this.current();
    const m = {
      id: "mac-" + randomUUID(),
      name: text(name, "macro name", 1024),
      box: await this.cipher.seal(text(data, "macro", 1024 * 1024)),
    };
    this.commit({ ...db, macros: [...db.macros, m] });
    return this.snapshot();
  }
  removeMacro(id: unknown) {
    const db = this.current();
    this.commit({ ...db, macros: db.macros.filter((m) => m.id !== idOf(id)) });
    return this.snapshot();
  }
  async forPlayback(id: unknown) {
    const m = this.current().macros.find((m) => m.id === idOf(id));
    if (!m) throw Error("Macro not found");
    return this.cipher.open(m.box);
  }
}
