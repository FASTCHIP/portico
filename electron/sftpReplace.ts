import * as path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { SFTPWrapper, Stats } from "ssh2";
import { channelOpen } from "./sftpChannel";

export const limit = 2 * 1024 * 1024;
const chunk = 32768;
export const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export const stamp = (a: Stats) => [a.mode, a.uid, a.gid, a.size, a.mtime].join(":");
type CB<T> = (err: Error | null | undefined, value: T) => void;
export const op = <T>(s: SFTPWrapper, f: (cb: CB<T>) => void) =>
  new Promise<T>((resolve, reject) => {
    const closed = () => finish(Error("Канал SFTP закрыт"));
    const finish = (err?: Error | null, value?: T) => {
      s.off("close", closed);
      s.off("end", closed);
      s.off("error", closed);
      if (err) reject(err);
      else resolve(value as T);
    };
    s.once("close", closed);
    s.once("end", closed);
    s.once("error", closed);
    if (!channelOpen(s)) return closed();
    try {
      f(finish);
    } catch (e) {
      finish(e instanceof Error ? e : Error(String(e)));
    }
  });
const conflict = () => Error("Файл на сервере изменился. Перезапись отменена");
function regular(a: Stats) {
  if (
    !a.isFile() ||
    !Number.isSafeInteger(a.size) ||
    a.size < 0 ||
    a.size > limit ||
    !Number.isInteger(a.mode) ||
    a.mode & 0o6000
  )
    throw Error("Только обычные файлы до 2 МиБ без setuid/setgid");
}
function replaceable(s: Stats) {
  // SFTP v3 cannot copy ACLs/xattrs or hard-link relationships. Refuse them if reported.
  const a = s as Stats & { extended?: object; nlink?: number };
  if (
    ![a.uid, a.gid, a.mtime].every((v) => Number.isInteger(v) && v >= 0) ||
    (a.extended && Object.keys(a.extended).length) ||
    (a.nlink !== undefined && a.nlink !== 1)
  )
    throw Error("Нельзя подтвердить сохранение владельца или специальных атрибутов");
}
export async function withFile<T>(
  s: SFTPWrapper,
  p: string,
  flag: "r" | "r+",
  fn: (h: Buffer, a: Stats) => Promise<T>,
) {
  const a = await op<Stats>(s, (cb) => s.lstat(p, cb));
  regular(a);
  const h = await op<Buffer>(s, (cb) => s.open(p, flag, cb));
  try {
    const b = await op<Stats>(s, (cb) => s.fstat(h, cb));
    if (stamp(a) !== stamp(b)) throw conflict();
    return await fn(h, b);
  } finally {
    await op<void>(s, (cb) => s.close(h, cb));
  }
}
export async function read(s: SFTPWrapper, h: Buffer, size: number) {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size;) {
    const want = Math.min(chunk, size - i);
    const n = await op<number>(s, (cb) => s.read(h, b, i, want, i, cb));
    if (!Number.isInteger(n) || n <= 0 || n > want) throw conflict();
    i += n;
  }
  return b;
}
type Version = { base: string; stamp: string };
async function checkOriginal(s: SFTPWrapper, p: string, v: Version) {
  // Check write access to the existing file. Never TRUNC, WRITE or SETSTAT this handle.
  return withFile(s, p, "r+", async (h, a) => {
    replaceable(a);
    if (
      stamp(a) !== v.stamp ||
      hash(await read(s, h, a.size)) !== v.base ||
      stamp(await op<Stats>(s, (cb) => s.fstat(h, cb))) !== v.stamp
    )
      throw conflict();
    return a;
  });
}
export async function replaceRemote(
  s: SFTPWrapper,
  p: string,
  version: Version,
  bytes: Buffer,
  checkActive: () => void,
) {
  checkActive();
  const original = await checkOriginal(s, p, version);
  checkActive();
  const stage = path.posix.join(path.posix.dirname(p), `.portico-${randomUUID()}.part`);
  const digest = hash(bytes);
  const h = await op<Buffer>(s, (cb) => s.open(stage, "xw+", { mode: 0o600 }, cb));
  let committed = false;
  try {
    let staged: Stats;
    try {
      const created = await op<Stats>(s, (cb) => s.fstat(h, cb));
      regular(created);
      replaceable(created);
      if (created.size !== 0 || created.mode & 0o077) throw Error("Временный файл не является приватным");
      for (let i = 0; i < bytes.length; i += chunk) {
        checkActive();
        await op<void>(s, (cb) => s.write(h, bytes, i, Math.min(chunk, bytes.length - i), i, cb));
      }
      const changeOwner = created.uid !== original.uid || created.gid !== original.gid;
      if (changeOwner) await op<void>(s, (cb) => s.fsetstat(h, { uid: original.uid, gid: original.gid }, cb));
      if (created.mode !== original.mode || changeOwner)
        await op<void>(s, (cb) => s.fsetstat(h, { mode: original.mode & 0o7777 }, cb));
      staged = await op<Stats>(s, (cb) => s.fstat(h, cb));
      if (
        staged.size !== bytes.length ||
        staged.mode !== original.mode ||
        staged.uid !== original.uid ||
        staged.gid !== original.gid ||
        hash(await read(s, h, staged.size)) !== digest
      )
        throw Error("Сервер не подтвердил содержимое, права или владельца временного файла");
    } finally {
      await op<void>(s, (cb) => s.close(h, cb));
    }
    if (stamp(await op<Stats>(s, (cb) => s.lstat(stage, cb))) !== stamp(staged)) throw conflict();
    // This narrows the optimistic check/rename window. SFTP v3 has no compare-and-swap with other writers.
    await checkOriginal(s, p, version);
    checkActive();
    try {
      await op<void>(s, (cb) => s.ext_openssh_rename(stage, p, cb));
    } catch (error) {
      const e = error as Error & { code?: number };
      if (e.code === 8 || /does not support this extended request/i.test(e.message))
        throw Error("Сервер не поддерживает атомарную замену SFTP. Оригинал не изменён");
      // If acknowledgement is lost, either whole version may be present. Never retry/roll back implicitly.
      throw Error("Сервер не подтвердил атомарную замену. Перед повтором откройте файл заново: " + e.message);
    }
    committed = true;
    return { stamp: stamp(staged), base: digest };
  } finally {
    // Only clean up after successful exclusive creation. Never remove the target, even if rename failed.
    if (!committed) await op<void>(s, (cb) => s.unlink(stage, cb)).catch(() => {});
  }
}
