"use strict";
const { test } = require("node:test"),
  A = require("node:assert/strict"),
  path = require("node:path"),
  Module = require("node:module");
function load(rel) {
  const file = path.join(__dirname, "../..", rel);
  const { outputFiles } = require("esbuild").buildSync({
    entryPoints: [file],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
  });
  const m = new Module(file, module);
  m.paths = module.paths;
  m._compile(outputFiles[0].text, file);
  return m.exports;
}
const { cpuTicks, cpuUsage, memory, rootDisk, uptime, loadOne, describe } =
  load("electron/sshMetricValues.ts");
const { SshMetricWatch } = load("electron/sshMetrics.ts");
const { EventEmitter } = require("node:events");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
test("CPU is an interval estimate, excludes guest double counting, treats iowait as idle and preserves 0%", () => {
  const a = cpuTicks("cpu 10 0 10 30 10 0 0 0 1 2\ncpu0 1\n"),
    b = cpuTicks("cpu 15 0 10 40 15 0 0 0 4 6\n");
  A.equal(cpuUsage(a, b), 25);
  A.equal(cpuUsage(null, b), null);
  A.equal(cpuUsage(b, b), null);
  A.equal(cpuUsage(b, a), null);
  A.equal(cpuUsage(b, cpuTicks("cpu 15 0 10 50 15 0 0 0 4 6\n")), 0);
  A.equal(cpuTicks("cpu 0 0 BAD 1\n"), null);
  A.equal(
    cpuUsage(cpuTicks("cpu 12 3 4 6\n"), cpuTicks("cpu 11 9 8 10\n")),
    null,
  );
});
test("RAM uses available rather than free, validates units/range and distinguishes full from unavailable", () => {
  A.deepEqual(
    memory("MemTotal: 16384 kB\nMemFree: 400 kB\nMemAvailable: 4096 kB\n"),
    { total: 16777216, used: 12582912 },
  );
  A.equal(memory("MemTotal: 1024 kB\nMemFree: 512 kB\n").used, null);
  A.equal(memory("MemTotal: 8 kB\nMemAvailable: 9 kB\n").used, null);
  A.deepEqual(memory("MemTotal: 4 kB\nMemAvailable: 0 kB\n"), {
    total: 4096,
    used: 4096,
  });
  A.equal(memory("MemTotal: 4 MB\n"), null);
});
test("root filesystem distinguishes reserved blocks and has df-style percent; invalid and oversized numbers are missing", () => {
  const f = { f_blocks: 100, f_bfree: 30, f_bavail: 20, f_frsize: 4096 };
  A.deepEqual(rootDisk(f), {
    used: 286720,
    total: 409600,
    available: 81920,
    pct: 78,
  });
  A.equal(rootDisk({ ...f, f_blocks: 0 }), null);
  A.equal(rootDisk({ ...f, f_bfree: 110 }), null);
  A.equal(rootDisk({ ...f, f_blocks: 10n ** 23n }), null);
  A.equal(rootDisk({ ...f, f_bfree: 100, f_bavail: 100 }).pct, 0);
  A.equal(rootDisk({ ...f, f_bfree: 100, f_bavail: 0 }), null);
});
test("uptime, 1-min load, online logical processors and short model/OS labels are bounded data", () => {
  const h = describe(
    'PRETTY_NAME="Ubuntu QA"\n',
    "processor : 0\nmodel name : QA CPU\n",
    "0-3,8-9\n",
  );
  A.deepEqual(h, { os: "Ubuntu QA", model: "QA CPU", cpus: 6 });
  A.equal(describe("", "", "0-3,2-5").cpus, null);
  A.equal(describe("", "", "0-99999999").cpus, null);
  A.equal(
    describe(
      'PRETTY_NAME="bad\u202ename"\n',
      "model name : x\u0007y\n",
      "0",
    ).os.includes("\u202e"),
    false,
  );
  A.equal(uptime("172805.88 1000.45"), 172805);
  A.equal(uptime("-2.0 2.0"), null);
  A.equal(loadOne("0.00 0.01 0.1 2/10 9"), 0);
  A.equal(loadOne("bad 1 1"), null);
});
function fake(opts = {}) {
  const s = new EventEmitter();
  let reads = 0,
    ends = 0;
  const paths = [],
    closed = [],
    cmds = [];
  s.end = () => {
    if (!ends++) s.emit("close");
  };
  s.open = (p, flag, cb) => {
    paths.push(p);
    A.equal(flag, "r");
    if (opts.stall === p) return;
    schedule(() => cb(null, Buffer.from(p)));
  };
  function schedule(f) {
    setImmediate(f);
  }
  s.read = (h, b, off, len, pos, cb) => {
    reads++;
    const p = h.toString(),
      v = opts.empty
        ? ""
        : {
            "/proc/stat": "cpu 10 0 0 20 0 0 0 0\n",
            "/proc/meminfo": "MemTotal: 8192 kB\nMemAvailable: 4096 kB\n",
            "/proc/uptime": "500.2 2.0\n",
            "/proc/loadavg": "0.2 0.1 0.1 1/9 23\n",
            "/etc/os-release": 'PRETTY_NAME="test"\n',
            "/proc/cpuinfo": "model name : tester\n",
            "/sys/devices/system/cpu/online": "0-1\n",
          }[p] || "";
    const bytes = Buffer.from(v).subarray(pos, pos + Math.min(13, len));
    bytes.copy(b, off);
    schedule(() => cb(null, bytes.length, b, pos));
  };
  s.close = (h, cb) => {
    closed.push(h.toString());
    schedule(() => cb(null));
  };
  s.ext_openssh_statvfs = (_p, cb) => {
    if (opts.noDisk) throw Error("no extension");
    schedule(() =>
      cb(null, { f_blocks: 20, f_bfree: 10, f_bavail: 10, f_frsize: 4096 }),
    );
  };
  const c = {
    sftp: (cb) => {
      if (opts.openLater) {
        opts.openLater.push(() => cb(null, s));
        return;
      }
      schedule(() => cb(null, s));
    },
    exec: () => cmds.push("exec"),
    shell: () => cmds.push("shell"),
  };
  return {
    s,
    c,
    paths,
    closed,
    cmds,
    get ends() {
      return ends;
    },
    get reads() {
      return reads;
    },
  };
}
const spin = async (f) => {
  for (let i = 0; i < 125; i++) {
    if (f()) return;
    await wait(4);
  }
  throw Error("test wait timed out");
};
function hub(peers) {
  const ev = [];
  const h = new SshMetricWatch(
    (id) => peers[id]?.c,
    (id) =>
      new Promise((res, rej) =>
        peers[id].c.sftp((e, s) => (e ? rej(e) : res(s))),
      ),
    (id, token, msg) => ev.push({ id, token, msg }),
    { interval: 250, warmup: 70, timeout: 100 },
  );
  return { ev, h };
}
test("bounded fixed SFTP reads succeed with short chunks; no shell, no paths from UI, disk extension optional", async () => {
  const a = fake({ noDisk: true }),
    { h, ev } = hub({ a });
  try {
    h.start("a", "A");
    await spin(() => ev.some((e) => e.msg.state === "live"));
    const v = ev.find((e) => e.msg.state === "live").msg;
    A.equal(v.sample.memory.used, 4194304);
    A.equal(v.sample.disk, null);
    A.equal(v.sample.cpu, null);
    A.equal(v.sample.info.cpus, 2);
    A.equal(v.sample.uptime, 500);
    A.deepEqual(a.cmds, []);
    A.deepEqual(
      new Set(a.paths),
      new Set([
        "/proc/stat",
        "/proc/meminfo",
        "/proc/uptime",
        "/proc/loadavg",
        "/etc/os-release",
        "/proc/cpuinfo",
        "/sys/devices/system/cpu/online",
      ]),
    );
    A.equal(a.closed.length, a.paths.length);
  } finally {
    h.stop();
  }
});
test("a delayed shared SFTP-open on A is ignored after switching to B; stale stop cannot stop B", async () => {
  const later = [],
    a = fake({ openLater: later }),
    b = fake(),
    { h, ev } = hub({ a, b });
  try {
    h.start("a", "A");
    await spin(() => later.length);
    h.start("b", "B");
    h.stop("a", "A");
    later[0]();
    await spin(() => ev.some((e) => e.id === "b" && e.msg.state === "live"));
    A.equal(a.ends, 0);
    A.equal(a.reads, 0);
    A(!ev.some((e) => e.id === "a" && e.msg.state === "live"));
    h.stop("b", "B");
    A.equal(b.ends, 0);
  } finally {
    h.stop();
  }
});
test("timeout cancels only the monitor work; the shared channel remains open and does not retry", async () => {
  const a = fake({ stall: "/proc/stat" }),
    { h, ev } = hub({ a });
  try {
    h.start("a", "A");
    await spin(() => ev.some((e) => e.msg.state === "timeout"));
    const n = a.paths.length;
    await wait(110);
    A.equal(a.paths.length, n);
    A.equal(a.ends, 0);
    A(!ev.some((e) => e.msg.state === "live"));
    A.deepEqual(a.cmds, []);
  } finally {
    h.stop();
  }
});
test("no Linux counters: stop once, never show disk alone as a Linux sample, and reject unknown pane", async () => {
  const a = fake({ empty: true }),
    { h, ev } = hub({ a });
  try {
    h.start("a", "A");
    await spin(() => ev.some((e) => e.msg.state === "unavailable"));
    A.equal(a.ends, 0);
    A(!ev.some((e) => e.msg.state === "live"));
    h.start("unknown", "X");
    A(ev.some((e) => e.id === "unknown" && e.msg.state === "ended"));
  } finally {
    h.stop();
  }
});
