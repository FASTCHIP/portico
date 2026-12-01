import type { Client, SFTPWrapper } from "ssh2";
import type { SshMetricEvent, SshHostInfo } from "../shared/sshMetrics";
import {
  cpuTicks,
  cpuUsage,
  describe,
  memory,
  loadOne,
  rootDisk,
  uptime,
} from "./sshMetricValues";

// Fixed read-only inputs. No renderer path, command, account, or network address is accepted.
const files = {
  stat: ["/proc/stat", 512],
  mem: ["/proc/meminfo", 4096],
  up: ["/proc/uptime", 96],
  load: ["/proc/loadavg", 96],
  os: ["/etc/os-release", 1536],
  model: ["/proc/cpuinfo", 4096],
  cpus: ["/sys/devices/system/cpu/online", 512],
} as const;
const cancelled = () => new Error("inactive SSH monitor");
type Done<T> = (err: Error | undefined | null, v?: T) => void;
function request<T>(
  signal: AbortSignal,
  run: (done: Done<T>) => void,
): Promise<T> {
  return new Promise((res, rej) => {
    if (signal.aborted) {
      rej(cancelled());
      return;
    }
    const cancel = () => rej(cancelled());
    signal.addEventListener("abort", cancel, { once: true });
    const done: Done<T> = (e, v) => {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) rej(cancelled());
      else if (e) rej(e);
      else res(v as T);
    };
    try {
      run(done);
    } catch (e) {
      done(e as Error);
    }
  });
}
// Slots count until OPEN fails or CLOSE is acknowledged, even if the UI no longer awaits the result.
// Keep one hung server from accumulating remote handles across tab switches. The channel also serves the file browser.
const slots = new WeakMap<SFTPWrapper, number>();
function reserve(s: SFTPWrapper) {
  const n = slots.get(s) || 0;
  if (n >= 24) return null;
  slots.set(s, n + 1);
  let done = false;
  return () => {
    if (!done) {
      done = true;
      slots.set(s, (slots.get(s) || 1) - 1);
    }
  };
}
function releaseHandle(s: SFTPWrapper, h: Buffer, release: () => void) {
  return new Promise<void>((res) => {
    const done = () => {
      release();
      res();
    };
    try {
      s.close(h, done);
    } catch {
      done();
    }
  });
}
async function text(
  s: SFTPWrapper,
  signal: AbortSignal,
  k: keyof typeof files,
) {
  const [path, cap] = files[k];
  if (signal.aborted) return "";
  const release = reserve(s);
  if (!release) return "";
  let h: Buffer | undefined;
  try {
    h = await request<Buffer>(signal, (cb) => {
      try {
        s.open(path, "r", (e, handle) => {
          if (e || !handle) {
            release();
            cb(e || Error("no handle"));
            return;
          }
          if (signal.aborted) {
            void releaseHandle(s, handle, release);
            cb(cancelled());
            return;
          }
          cb(null, handle);
        });
      } catch (e) {
        release();
        throw e;
      }
    });
    const b = Buffer.alloc(cap);
    let pos = 0;
    for (let count = 0; pos < cap && count < 64; count++) {
      const n = await request<number>(signal, (cb) =>
        s.read(h!, b, pos, cap - pos, pos, (e, n) => cb(e, n)),
      );
      if (!Number.isSafeInteger(n) || n < 0 || n > cap - pos) return "";
      if (!n) break;
      pos += n;
      // Limit transfer even on a many-core host. Never stat/readFile procfs: sizes can be zero.
      if (
        (k === "stat" || k === "up" || k === "load" || k === "cpus") &&
        b.subarray(0, pos).includes(10)
      )
        break;
      if (
        k === "model" &&
        /^(?:model name|Hardware)\s*:[^\n]+\n/im.test(
          b.toString("utf8", 0, pos),
        )
      )
        break;
      if (
        k === "mem" &&
        /^MemAvailable:[^\n]+\n/m.test(b.toString("ascii", 0, pos)) &&
        /^MemTotal:[^\n]+\n/m.test(b.toString("ascii", 0, pos))
      )
        break;
    }
    return b.toString("utf8", 0, pos);
  } catch {
    return "";
  } finally {
    if (h) {
      const reply = releaseHandle(s, h, release);
      if (!signal.aborted)
        try {
          await request<void>(signal, (cb) => {
            void reply.then(() => cb(null));
          });
        } catch {
          /* only the pending read is cancelled, never the SFTP browser */
        }
    }
  }
}
type State = {
  id: string;
  token: string;
  client: Client;
  ac: AbortController;
  s?: SFTPWrapper;
  off?: () => void;
  timer?: NodeJS.Timeout;
  deadline?: NodeJS.Timeout;
  ticks: number[] | null;
  info: SshHostInfo | null;
};
export class SshMetricWatch {
  private current: State | null = null;
  constructor(
    private client: (id: string) => Client | undefined,
    private acquire: (id: string) => Promise<SFTPWrapper>,
    private send: (id: string, token: string, v: SshMetricEvent) => void,
    private timing = { interval: 5000, warmup: 1000, timeout: 8000 },
  ) {}
  stop(id?: string, token?: string) {
    const v = this.current;
    if (
      !v ||
      (id !== undefined && v.id !== id) ||
      (token !== undefined && v.token !== token)
    )
      return;
    this.current = null;
    clearTimeout(v.timer);
    clearTimeout(v.deadline);
    v.off?.();
    v.ac.abort();
  }
  start(id: string, token: string) {
    const c = this.client(id);
    if (
      this.current?.id === id &&
      this.current.token === token &&
      c === this.current.client
    )
      return;
    this.stop();
    if (!c) {
      this.send(id, token, { state: "ended" });
      return;
    }
    const v: State = {
      id,
      token,
      client: c,
      ac: new AbortController(),
      info: null,
      ticks: null,
    };
    this.current = v;
    this.send(id, token, { state: "opening" });
    this.arm(v);
    void (async () => {
      try {
        const channel = await this.acquire(id);
        if (this.current !== v) return;
        if (this.client(id) !== c) {
          this.fail(v, "ended");
          return;
        }
        v.s = channel;
        const lost = () => this.fail(v, "sftp");
        channel.on("error", lost);
        channel.once("end", lost);
        channel.once("close", lost);
        v.off = () => {
          channel.removeListener("error", lost);
          channel.removeListener("end", lost);
          channel.removeListener("close", lost);
        };
        await this.tick(v, true);
      } catch {
        this.fail(v, "sftp");
      }
    })();
  }
  private arm(v: State) {
    clearTimeout(v.deadline);
    v.deadline = setTimeout(() => this.fail(v, "timeout"), this.timing.timeout);
  }
  private fail(v: State, reason: "sftp" | "timeout" | "ended" | "unavailable") {
    if (this.current !== v) return;
    this.stop();
    this.send(v.id, v.token, { state: reason });
  }
  private async tick(v: State, first: boolean) {
    if (this.current !== v) return;
    if (this.client(v.id) !== v.client) {
      this.fail(v, "ended");
      return;
    }
    this.arm(v);
    const signal = v.ac.signal,
      s = v.s!;
    try {
      const [a, b, c, d] = await Promise.all(
        (["stat", "mem", "up", "load"] as const).map((k) => text(s, signal, k)),
      );
      if (signal.aborted) return;
      const ticks = cpuTicks(a),
        ram = memory(b),
        up = uptime(c),
        load = loadOne(d);
      if (!ticks && !ram && up === null && load === null) {
        this.fail(v, "unavailable");
        return;
      }
      const [info, disk] = await Promise.all([
        v.info ||
          Promise.all(
            (["os", "model", "cpus"] as const).map((k) => text(s, signal, k)),
          ).then((x) => describe(x[0], x[1], x[2])),
        request<unknown>(signal, (cb) => s.ext_openssh_statvfs("/", cb))
          .then(rootDisk)
          .catch(() => null),
      ]);
      if (this.current !== v || signal.aborted) return;
      if (this.client(v.id) !== v.client) {
        this.fail(v, "ended");
        return;
      }
      v.info = info;
      const pct = cpuUsage(v.ticks, ticks);
      v.ticks = ticks;
      clearTimeout(v.deadline);
      this.send(v.id, v.token, {
        state: "live",
        sample: { cpu: pct, memory: ram, disk, uptime: up, load, info },
      });
      if (this.current === v)
        v.timer = setTimeout(
          () => void this.tick(v, false),
          first && ticks ? this.timing.warmup : this.timing.interval,
        );
    } catch {
      this.fail(v, "sftp");
    }
  }
}
