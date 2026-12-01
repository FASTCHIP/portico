import { app, dialog, type BrowserWindow } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import type { Stats } from "ssh2";
import { getSftp, getSshClient } from "./ssh";
import { handle } from "./security/ipcGuard";
import { requireFileName, requireString } from "./security/validate";
import { hash, limit, op, read, replaceRemote, stamp, withFile } from "./sftpReplace";

const local = (d: string) => path.join(d, "draft.txt");
const bom = Buffer.from([0xef, 0xbb, 0xbf]);
type Client = NonNullable<ReturnType<typeof getSshClient>>;
type Doc = {
  id: string;
  client: Client;
  p: string;
  dir: string;
  base: string;
  stamp: string;
  bom: boolean;
  crlf: boolean;
  busy: boolean;
  recover: boolean;
  closed: boolean;
};
function remote(dir: unknown, name: unknown) {
  const d = requireString(dir, "directory");
  if (!path.posix.isAbsolute(d)) throw Error("Нужен абсолютный путь");
  return path.posix.join(d, requireFileName(name));
}
function persistDraft(dir: string, bytes: Buffer) {
  const tmp = path.join(dir, randomUUID() + ".tmp");
  try {
    fs.writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600, flush: true });
    fs.renameSync(tmp, local(dir));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
export function registerEdit(window: () => BrowserWindow | null) {
  const docs = new Map<string, Doc>();
  const writes = new WeakMap<Client, Set<string>>();
  const close = (token: string) => {
    const x = docs.get(token);
    if (!x) return;
    x.closed = true;
    if (x.busy) return;
    if (!x.recover) fs.rmSync(x.dir, { recursive: true, force: true });
    docs.delete(token);
  };
  app.on("will-quit", () => {
    for (const token of docs.keys()) close(token);
  });
  handle("edit:open", async (_, id, dir, name) => {
    const p = remote(dir, name),
      client = getSshClient(id);
    if (!client || docs.size >= 16) throw Error("Редактор недоступен");
    const s = await getSftp(id);
    return withFile(s, p, "r", async (h, a) => {
      const b = await read(s, h, a.size);
      if (b.includes(0)) throw Error("Двоичный файл");
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(b);
      } catch {
        throw Error("Редактор поддерживает UTF-8");
      }
      if (/\r(?!\n)/.test(text) || (/\r\n/.test(text) && /(?<!\r)\n/.test(text)))
        throw Error("Неоднородные окончания строк");
      if (getSshClient(id) !== client || docs.size >= 16) throw Error("Редактор недоступен");
      const d = fs.mkdtempSync(path.join(app.getPath("temp"), "portico-edit-")),
        token = randomUUID();
      try {
        fs.writeFileSync(local(d), b, { mode: 0o600, flag: "wx" });
        docs.set(token, {
          id,
          client,
          p,
          dir: d,
          base: hash(b),
          stamp: stamp(a),
          bom: b.subarray(0, 3).equals(bom),
          crlf: text.includes("\r\n"),
          busy: false,
          recover: false,
          closed: false,
        });
        return { token, text: text.replaceAll("\r\n", "\n") };
      } catch (e) {
        fs.rmSync(d, { recursive: true, force: true });
        throw e;
      }
    });
  });
  handle("edit:close", (_, token) => close(token));
  handle("edit:save", async (_, token, input) => {
    const x = docs.get(token);
    if (!x || x.busy || x.closed) throw Error("Документ недоступен");
    const t = requireString(input, "text", limit);
    if (t.includes("\0")) throw Error("Недопустимый символ");
    const bytes = Buffer.from((x.bom ? "\ufeff" : "") + (x.crlf ? t.replaceAll("\n", "\r\n") : t));
    if (bytes.length > limit) throw Error("Файл больше 2 МиБ");
    x.busy = true;
    try {
      try {
        persistDraft(x.dir, bytes);
      } catch {
        throw Error("Не удалось сохранить локальный черновик. Отправка на сервер не начата");
      }
      x.recover = true;
      const checkActive = () => {
        if (x.closed || x.client !== getSshClient(x.id)) throw Error("Документ или SSH-соединение закрыты");
      };
      try {
        checkActive();
        let paths = writes.get(x.client);
        if (!paths) {
          paths = new Set();
          writes.set(x.client, paths);
        }
        if (paths.has(x.p)) throw Error("Другой редактор уже сохраняет этот файл");
        paths.add(x.p);
        try {
          Object.assign(x, await replaceRemote(await getSftp(x.id), x.p, x, bytes, checkActive));
        } finally {
          paths.delete(x.p);
        }
      } catch (e) {
        throw Error(String(e) + "; локальная копия: " + local(x.dir));
      }
      x.recover = false;
      return true;
    } finally {
      x.busy = false;
      if (x.closed) close(token);
    }
  });
  handle("edit:delete", async (_, id, dir, name) => {
    const p = remote(dir, name),
      c = getSshClient(id),
      w = window();
    if (!c || !w) throw Error("Нет соединения");
    const s = await getSftp(id),
      a = await op<Stats>(s, (cb) => s.lstat(p, cb));
    const ans = await dialog.showMessageBox(w, {
      type: "warning",
      buttons: ["Отмена", "Удалить"],
      defaultId: 0,
      cancelId: 0,
      message: a.isDirectory() ? "Удалить пустую папку?" : "Удалить файл с сервера?",
      detail: JSON.stringify(p),
    });
    if (ans.response !== 1) return false;
    if (c !== getSshClient(id) || stamp(await op<Stats>(s, (cb) => s.lstat(p, cb))) !== stamp(a))
      throw Error("Объект или соединение изменились");
    await op<void>(s, (cb) => (a.isDirectory() ? s.rmdir(p, cb) : s.unlink(p, cb)));
    return true;
  });
}
