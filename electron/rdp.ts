import { BrowserWindow, app, dialog } from "electron";
import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { X509Certificate, createHash } from "crypto";
import { handle } from "./security/ipcGuard";
import type { Profiles } from "./profiles";
import { readHostMetrics } from "./rdpHostMetrics";
import { newMonitor, pollWindows } from './rdpMonitor';
import type { MetricsResult } from '../shared/rdpMetrics';
const monitors = new WeakMap<ReturnType<typeof spawn>,ReturnType<typeof newMonitor>>();
const ready = new WeakSet<ReturnType<typeof spawn>>();
const sessions = new Map<string, ReturnType<typeof spawn>>();
const starting = new Map<string, symbol>();
const pendingPasswords = new WeakMap<ReturnType<typeof spawn>, Buffer>();
function forgetPassword(child: ReturnType<typeof spawn>) {
  pendingPasswords.get(child)?.fill(0);
  pendingPasswords.delete(child);
}
function rememberRequest(input: unknown, once: string): {scope: 'session'} | {scope:'book'; name:string} | undefined {
  if (input === undefined) return;
  if (!once || typeof input !== 'object' || !input || Array.isArray(input)) throw Error('Недопустимый режим хранения');
  const r=input as Record<string,unknown>, keys=Object.keys(r);
  if (r.scope==='session' && keys.length===1) return {scope:'session'};
  if (r.scope==='book' && keys.length===2 && typeof r.name==='string' && r.name.trim() && r.name.length<=160) return {scope:'book',name:r.name.trim()};
  throw Error('Недопустимый режим хранения');
}
function stopSession(id: string) {
  starting.delete(id);
  const child = sessions.get(id);
  sessions.delete(id);
  if (child) { forgetPassword(child); child.kill(); }
}
export function stopRdp() {
  starting.clear();
  for (const id of sessions.keys()) stopSession(id);
}
const words = (...nums: number[]) => {
  const b = Buffer.alloc(nums.length * 4);
  nums.forEach((n, i) => b.writeUInt32LE(n >>> 0, i * 4));
  return b;
};
export function registerRdp(profiles: Profiles, window: () => BrowserWindow | null) {
  handle("rdp:metrics", async (_, id, lang):Promise<MetricsResult> => {
    const c=sessions.get(id), m=c && monitors.get(c), w=window();
    if(!c || !m || !w || w.isDestroyed())return {ok:false,code:starting.has(id)?'not-ready':'ended'};
    return pollWindows(m,{
      platform:process.platform, ready:ready.has(c), now:()=>performance.now(),
      current:()=>sessions.get(id)===c && !c.killed && !w.isDestroyed() && !w.webContents.isDestroyed(),
      approve:async host=>(await dialog.showMessageBox(w,{
        type:'question', message:lang==='en'?'Get Windows counters over WinRM?':'Получить показатели Windows через WinRM?',
        detail:lang==='en'?`Server: ${host}\nA separate CIM query uses the Windows account running Portico, not the RDP password. Consent is limited to this session.`:`Сервер: ${host}\nОтдельный запрос CIM от учётной записи Windows, под которой запущен Portico. Пароль из RDP не передаётся. Разрешение действует только для этого сеанса.`,
        buttons:lang==='en'?['Cancel','Allow']:['Отмена','Разрешить'], defaultId:0, cancelId:0,
      })).response===1,
      read:readHostMetrics,
    });
  });
  handle("rdp:stop", (_, id) => stopSession(id));
  handle("rdp:input", (_, id, t, a, b) => {
    const c = sessions.get(id);
    if (
      !c ||
      !ready.has(c) ||
      !c.stdin?.writable ||
      c.stdin.writableLength > 32768 ||
      ![1, 2, 3, 4].includes(t) ||
      ![a, b].every(Number.isInteger)
    )
      return;
    c.stdin.write(words(t, a, b));
  });
  handle("rdp:start", async (_, id, pid, once, storage, destination) => {
    if (
      typeof id !== "string" ||
      !/^[-\w:]{1,160}$/.test(id) ||
      sessions.has(id) ||
      starting.has(id) ||
      sessions.size + starting.size >= 8
    )
      throw Error("Invalid session");
    if (typeof once !== "string" || once.length > 65536) throw Error("Invalid password");
    const remember = rememberRequest(storage, once);
    const ticket = Symbol(id);
    starting.set(id, ticket);
    const requireActive = () => {
      if (starting.get(id) !== ticket) throw Error("Запуск RDP отменён");
    };
    try {
      const {cfg, stamp} = await profiles.run(async () => {
        requireActive();
        const cfg=await profiles.forConnection(pid, 'rdp');
        // A tab may still display the original server while its bookmark is edited elsewhere.
        if ((once || destination !== undefined) && (!destination || typeof destination!=='object' || Array.isArray(destination) ||
            Object.keys(destination).length!==4 || destination.host!==cfg.host || destination.port!==cfg.port ||
            destination.username!==cfg.username || destination.card!==!!cfg.rdpCardLogin)) {
          throw Error('Параметры входа изменились. Откройте подключение заново.');
        }
        const stamp=remember ? profiles.rdpLoginStamp(pid) : undefined;
        if (remember && (cfg.rdpCardLogin || !stamp)) throw Error('Пароль для этого режима входа не сохраняется');
        return {cfg, stamp};
      });
      requireActive();
      const pwd = cfg.rdpCardLogin ? once : once || cfg.password;
      if (!pwd) throw Error(cfg.rdpCardLogin ? "Введите разовый PIN смарт-карты" : "Введите пароль");
      const dir = path.join(__dirname, "..", "native", "rdp", process.platform + "-" + process.arch),
        exe = path.join(dir, process.platform === "win32" ? "portico-rdp.exe" : "portico-rdp");
      if (!fs.existsSync(exe)) throw Error("В этой сборке нет встроенного FreeRDP для данной платформы");
      const w = window();
      if (!w || w.isDestroyed() || sessions.has(id)) throw Error("Window closed");
      requireActive();
      const c = spawn(
        exe,
        [
          ...(cfg.rdpQuality && cfg.rdpQuality !== "auto" ? ["--" + cfg.rdpQuality] : []),
          ...(cfg.rdpCardLogin ? ["--card-logon"] : []),
          ...(cfg.rdpCards ? ["--redirect-smartcards"] : []),
        ],
        {
          cwd: dir,
          env: { ...process.env, OPENSSL_MODULES: path.join(dir, "ossl-modules") },
          windowsHide: true,
          stdio: ["pipe", "pipe", "ignore"],
        },
      );
      if (remember) pendingPasswords.set(c, Buffer.from(once, "utf8"));
      sessions.set(id, c);
      starting.delete(id);
      monitors.set(c, newMonitor(cfg.host));
      const emit = (type: string, v?: unknown) => {
        if (!w.isDestroyed() && !w.webContents.isDestroyed() && sessions.get(id) === c)
          w.webContents.send("rdp:event", id, type, v);
      };
      let connected = false,
        err = false;
      const fail = (s: string) => {
        err = true;
        forgetPassword(c);
        emit("error", s);
        c.kill();
      };
      const timer = setTimeout(() => fail("Время ожидания RDP истекло"), 90000);
      c.once("error", () => fail("Не удалось запустить встроенный FreeRDP"));
      c.stdin.on("error", () => {});
      c.once("close", () => {
        forgetPassword(c);
        clearTimeout(timer);
        if (!err) emit("error", connected ? "Сеанс завершён" : "Не удалось установить RDP-соединение");
        if (sessions.get(id) === c) sessions.delete(id);
      });
      let header = Buffer.alloc(8),
        used = 0,
        type = 0,
        payload: Buffer | null = null;
      async function receive(t: number, data: Buffer) {
        if (err || sessions.get(id) !== c) return;
        if (t === 3) {
          const fp = new X509Certificate(data).fingerprint256;
          const k = createHash("sha256")
            .update(JSON.stringify([cfg.host.toLowerCase(), cfg.port]))
            .digest("hex");
          const pins = path.join(app.getPath("userData"), "rdp-certificates");
          fs.mkdirSync(pins, { recursive: true });
          const f = path.join(pins, k);
          if (fs.existsSync(f)) {
            if (fs.readFileSync(f, "utf8") !== fp)
              throw Error("Сертификат RDP изменился. Вход заблокирован.");
          } else {
            const q = await dialog.showMessageBox(w!, {
              type: "warning",
              message: "Доверять сертификату RDP?",
              detail: `${cfg.host}:${cfg.port}\nSHA-256: ${fp}`,
              buttons: ["Отмена", "Доверять"],
              defaultId: 0,
              cancelId: 0,
            });
            if (q.response !== 1) throw Error("Сертификат отклонён");
            if (sessions.get(id) !== c) return;
            fs.writeFileSync(f, fp, { flag: "wx", mode: 0o600 });
          }
          if (sessions.get(id) === c) c.stdin.write(Buffer.from([1]));
        } else if (t === 1) {
          if (connected || data.length) throw Error("Invalid RDP sign-in event");
          ready.add(c);
          connected = true;
          clearTimeout(timer);
          emit("connected");
          const supplied = pendingPasswords.get(c);
          if (supplied && remember && stamp) {
            const live = () => sessions.get(id)===c && !err && !c.killed && !w!.isDestroyed() && !w!.webContents.isDestroyed();
            try {
              await profiles.run(()=>profiles.rememberRdpLogin(pid,stamp,supplied,remember.scope==='book'?remember.name:undefined,live));
              if (live()) emit('credential-saved');
            } catch { if (live()) emit('credential-error','Проверьте название записи и доступность хранилища.'); }
            finally { forgetPassword(c); }
          }
        } else if (t === 2) {
          fail("Ошибка FreeRDP: 0x" + data.readUInt32LE().toString(16));
        } else if (t === 6) {
          if (!connected || data.length !== 20) throw Error("Invalid telemetry");
          emit("stats", {
            rx: data.readUInt32LE(0),
            tx: data.readUInt32LE(4),
            rtt: data.readUInt32LE(8) || null,
            bw: data.readUInt32LE(12) || null,
            fps: data.readUInt32LE(16),
          });
        } else if (t === 5) emit("idle");
        else if (t === 4) {
          const x = data.readUInt32LE(),
            y = data.readUInt32LE(4);
          if (!connected || !x || !y || x > 2560 || y > 1600 || data.length !== 8 + x * y * 4)
            throw Error("Invalid RDP frame");
          emit("frame", data);
        }
      }
      c.stdout.on("data", (chunk: Buffer) => {
        while (chunk.length) {
          if (!payload) {
            const n = Math.min(8 - used, chunk.length);
            chunk.copy(header, used, 0, n);
            used += n;
            chunk = chunk.subarray(n);
            if (used < 8) continue;
            type = header.readUInt32LE();
            const size = header.readUInt32LE(4);
            if (
              type < 1 ||
              type > 6 ||
              (type === 6 && size !== 20) ||
              size > 16384008 ||
              (type === 3 && size > 65536)
            )
              return fail("Invalid FreeRDP message");
            payload = Buffer.alloc(size);
            used = 0;
          }
          const n = Math.min(payload.length - used, chunk.length);
          chunk.copy(payload, used, 0, n);
          used += n;
          chunk = chunk.subarray(n);
          if (used === payload.length) {
            void receive(type, payload).catch((e) => fail(String(e)));
            payload = null;
            used = 0;
          }
        }
      });
      const user = cfg.username.split("\\"),
        [domain, login] = user.length === 2 ? user : ["", cfg.username];
      const parts = [cfg.host, login, domain, pwd].map((x) => Buffer.from(x));
      const [width, height] = (cfg.rdpSize || "1280x720").split("x").map(Number);
      const init = Buffer.concat([
        ...parts.flatMap((b) => [words(b.length), b]),
        words(cfg.port, width, height),
      ]);
      c.stdin.write(init, () => init.fill(0));
      parts.forEach((b) => b.fill(0));
      return true;
    } finally {
      if (starting.get(id) === ticket) starting.delete(id);
    }
  });
}
