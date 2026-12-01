"use strict";
// Real loopback SSHv2/SFTPv3 transport. No process execution and no host filesystem access.
const { Server, utils } = require("ssh2"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict");
const HOST = "127.0.0.1",
  C = utils.sftp.STATUS_CODE;
const str = (v) => {
  const b = Buffer.from(v),
    n = Buffer.alloc(4);
  n.writeUInt32BE(b.length);
  return Buffer.concat([n, b]);
};
async function start(which) {
  assert(which === "Alpha" || which === "Beta");
  const key = utils.generateKeyPairSync("ed25519"),
    pw = crypto.randomBytes(32).toString("hex");
  const gate = { proc: true, hold: null },
    trace = {
      auth: 0,
      exec: 0,
      unexpected: 0,
      opens: 0,
      reads: 0,
      closes: 0,
      commands: [],
      peers: [],
      diskRequests: 0,
      liveHandles: 0,
    };
  const clients = new Set();
  const server = new Server({ hostKeys: [key.private] }, (client) => {
    clients.add(client);
    client.on("error", () => {});
    client.once("close", () => clients.delete(client));
    let n = 0,
      instance;
    client.on("authentication", (ctx) => {
      if (
        ctx.method === "password" &&
        ctx.username === "fixture" &&
        ctx.password === pw
      ) {
        n = ++trace.auth;
        instance = { index: n, stat: 0, sftps: 0, shells: 0 };
        trace.peers.push(instance);
        ctx.accept();
      } else ctx.reject(["password"]);
    });
    client.on("session", (accept) => {
      const se = accept();
      se.on("pty", (ack) => ack?.());
      se.on("window-change", (ack) => ack?.());
      se.on("exec", (_, reject) => {
        trace.exec++;
        reject?.();
      });
      se.on("shell", (ack) => {
        const ch = ack();
        instance.shells++;
        ch.on("error", () => {});
        ch.write("Portico QA · " + which + "\r\nfixture@qa:~$ ");
        ch.on("data", (b) => {
          trace.commands.push(b.toString());
          if (b.toString().trim() === "PING") ch.write("PONG\r\n");
        });
      });
      se.on("sftp", (ack) => {
        instance.sftps++;
        const s = ack(),
          wire = s._protocol,
          proxy = Object.create(wire),
          disk = which === "Alpha";
        proxy.channelData = (id, b) => {
          if (id === s.outgoing.id && b.length === 9 && b[4] === 2 && disk) {
            b = Buffer.concat([b, str("statvfs@openssh.com"), str("2")]);
            b.writeUInt32BE(b.length - 4);
          }
          return wire.channelData(id, b);
        };
        s._protocol = proxy;
        const handles = new Map(),
          attrs = {
            mode: 0o100444,
            size: 0,
            uid: 1,
            gid: 1,
            mtime: 1720000000,
            atime: 1720000000,
          };
        let seq = 0;
        function handle(req, path, b) {
          const h = "h" + ++seq;
          handles.set(h, { path, b, listed: false });
          trace.liveHandles++;
          s.handle(req, Buffer.from(h));
        }
        function file(p) {
          const beta = which === "Beta",
            ram = (beta ? 8 : n === 1 ? 16 : 32) * 1048576;
          switch (p) {
            case "/proc/stat": {
              const i = ++instance.stat,
                pct = beta ? 61 : 23;
              return `cpu  ${100 + i * pct} 0 100 ${1000 + i * (100 - pct)} 0 0 0 0 0 0\ncpu0 2 0 12 80 0 0 0 0 0 0\n`;
            }
            case "/proc/meminfo":
              return `MemTotal: ${ram} kB\nMemFree: 128 kB\nMemAvailable: ${ram / 2} kB\n`;
            case "/proc/uptime":
              return `${beta ? 864310 : 172850}.57 1748232.11\n`;
            case "/proc/loadavg":
              return "0.25 0.12 0.07 1/31 120\n";
            case "/etc/os-release":
              return `PRETTY_NAME="Linux QA ${which}"\n`;
            case "/proc/cpuinfo":
              return `processor : 0\nmodel name : QA CPU ${which} ${n}\n`;
            case "/sys/devices/system/cpu/online":
              return beta ? "0-3\n" : "0-7\n";
            default:
              throw Error("unknown test path");
          }
        }
        s.on("REALPATH", (r, p) =>
          s.name(r, [
            {
              filename: p === "/docs" ? p : "/",
              longname: "/",
              attrs: { ...attrs, mode: 0o040755 },
            },
          ]),
        );
        s.on("OPENDIR", (r, p) => handle(r, p, null));
        s.on("READDIR", (r, h) => {
          const a = handles.get(h.toString());
          if (!a || a.listed) return s.status(r, C.EOF);
          a.listed = true;
          const name = a.path === "/docs" ? "sample.txt" : "docs";
          s.name(r, [
            {
              filename: name,
              longname: name,
              attrs: { ...attrs, mode: name === "docs" ? 0o040755 : 0o100444 },
            },
          ]);
        });
        s.on("OPEN", (r, p, flags) => {
          trace.opens++;
          if (flags !== 1) {
            trace.unexpected++;
            return s.status(r, C.PERMISSION_DENIED);
          }
          if (!gate.proc) return s.status(r, C.PERMISSION_DENIED);
          let b;
          try {
            b = Buffer.from(file(p));
          } catch {
            trace.unexpected++;
            return s.status(r, C.PERMISSION_DENIED);
          }
          handle(r, p, b);
        });
        s.on("READ", (r, h, off, len) => {
          const a = handles.get(h.toString());
          if (!a || !a.b) return s.status(r, C.FAILURE);
          trace.reads++;
          const reply = () => {
            if (!handles.has(h.toString()) || off >= a.b.length)
              return s.status(r, C.EOF);
            s.data(r, a.b.subarray(off, off + len));
          };
          if (a.path === "/proc/stat" && gate.hold) {
            const g = gate.hold;
            gate.hold = null;
            g(reply);
            return;
          }
          reply();
        });
        s.on("FSTAT", (r) => s.attrs(r, attrs));
        s.on("STAT", (r) => s.attrs(r, attrs));
        s.on("CLOSE", (r, h) => {
          if (handles.delete(h.toString())) trace.liveHandles--;
          trace.closes++;
          s.status(r, C.OK);
        });
        s.on("EXTENDED", (r, name, payload) => {
          if (
            !disk ||
            name !== "statvfs@openssh.com" ||
            !Buffer.from(payload).equals(str("/"))
          ) {
            trace.unexpected++;
            return s.status(r, C.OP_UNSUPPORTED);
          }
          trace.diskRequests++;
          const counts = [
              4096n,
              4096n,
              100000n,
              30000n,
              20000n,
              1200n,
              500n,
              500n,
              0n,
              0n,
              255n,
            ],
            b = Buffer.alloc(9 + 8 * counts.length);
          b.writeUInt32BE(b.length - 4);
          b[4] = 201;
          b.writeUInt32BE(r, 5);
          counts.forEach((v, i) => b.writeBigUInt64BE(v, 9 + i * 8));
          wire.channelData(s.outgoing.id, b);
        });
        for (const op of [
          "WRITE",
          "REMOVE",
          "RENAME",
          "MKDIR",
          "SETSTAT",
          "FSETSTAT",
        ])
          s.on(op, (r) => {
            trace.unexpected++;
            s.status(r, C.PERMISSION_DENIED);
          });
        s.on("error", () => {});
        s.once("close", () => {
          trace.liveHandles -= handles.size;
          handles.clear();
        });
      });
    });
  });
  await new Promise((res, rej) => {
    server.once("error", rej);
    server.listen(0, HOST, res);
  });
  const port = server.address().port;
  return {
    host: HOST,
    port,
    password: pw,
    pin: utils.parseKey(key.public).getPublicSSH().toString("base64"),
    gate,
    trace,
    close() {
      for (const c of clients) c.end();
      if (server.address()) server.close();
    },
  };
}
module.exports = { start };
