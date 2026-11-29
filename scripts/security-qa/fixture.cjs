"use strict";
// Disposable QA peers: loopback only, two named in-memory files, no OS shell.
const net = require("node:net"),
  crypto = require("node:crypto");
const { Server, utils } = require("ssh2");
const HOST = "127.0.0.1",
  C = utils.sftp.STATUS_CODE;
const listen = (s) =>
  new Promise((res, rej) => {
    s.once("error", rej);
    s.listen(0, HOST, () => res(s.address().port));
  });
const free = async () => {
  const s = net.createServer();
  const p = await listen(s);
  await new Promise((r) => s.close(r));
  return p;
};
const pair = () => utils.generateKeyPairSync("ed25519");
function bridge(a, b) {
  a.on("error", () => b.destroy());
  b.on("error", () => a.destroy());
  a.on("close", () => b.destroy());
  b.on("close", () => a.destroy());
  a.pipe(b);
  b.pipe(a);
}
function fileService(s, files) {
  const handles = new Map();
  let seq = 0;
  const attrs = (p) => ({
    size: files.get(p)?.length || 0,
    mode: (p === "/" || p === "/docs") ? 0o040700 : p === "/welcome.txt" ? 0o100751 : 0o100600,
    uid: 1,
    gid: 1,
    atime: 1720000000,
    mtime: 1720000000,
  });
  const entry = (p) => ({ filename: p.split("/").pop(), longname: p.split("/").pop(), attrs: attrs(p) });
  const temp = (p) => /^\/(?:docs\/)?\.portico-[0-9a-f-]{36}\.part$/.test(p);
  const open = (i, p) => {
    const h = String(++seq);
    handles.set(h, { p, read: false });
    s.handle(i, Buffer.from(h));
  };
  s.on("REALPATH", (i, p) => s.name(i, [{ filename: p === "/docs" ? p : "/", longname: "/", attrs: attrs("/") }]))
    .on("OPENDIR", (i, p) => open(i, p === "/docs" ? p : "/"))
    .on("READDIR", (i, h) => {
      const a = handles.get(h.toString());
      if (!a || a.read) return s.status(i, C.EOF);
      a.read = true;
      s.name(i, (a.p==="/docs"?["/docs/nested.txt"]:["/docs",...files.keys()]).map(entry));
    })
    .on("OPEN", (i, p, flags) => {
      const n = "/" + p.split("/").filter(Boolean).join("/");
      if (!["/welcome.txt", "/upload.txt"].includes(n) && !temp(n)) return s.status(i, C.NO_SUCH_FILE);
      if (flags & 32 && files.has(n)) return s.status(i, C.FAILURE);
      if (!files.has(n) && !(flags & 8)) return s.status(i, C.NO_SUCH_FILE);
      if (flags & 16 || !files.has(n)) files.set(n, Buffer.alloc(0));
      open(i, n);
    })
    .on("RENAME", (i, a, b) => {
      if (!temp(a) || !files.has(a) || !["/upload.txt","/docs/upload.txt"].includes(b) || files.has(b)) return s.status(i, C.FAILURE);
      files.set(b, files.get(a));
      files.delete(a);
      s.status(i, C.OK);
    })
    .on("REMOVE", (i, p) => {
      if (!temp(p) && p!=="/welcome.txt") return s.status(i, C.FAILURE);
      files.delete(p);
      s.status(i, C.OK);
    })
    .on("READ", (i, h, off, len) => {
      const a = handles.get(h.toString()),
        b = a && files.get(a.p);
      if (!b) return s.status(i, C.FAILURE);
      if (off >= b.length) return s.status(i, C.EOF);
      s.data(i, b.subarray(off, off + len));
    })
    .on("WRITE", (i, h, off, b) => {
      const a = handles.get(h.toString());
      if (!a || (!temp(a.p) && a.p!=="/welcome.txt") || off + b.length > 32768) return s.status(i, C.FAILURE);
      const old = files.get(a.p);
      const next = Buffer.alloc(Math.max(old.length, off + b.length));
      old.copy(next);
      b.copy(next, off);
      files.set(a.p, next);
      s.status(i, C.OK);
    })
    .on("FSETSTAT",(i,h,a)=>{const file=handles.get(h.toString())?.p;if(file!=='/welcome.txt'||a.size===undefined)return s.status(i,C.FAILURE);files.set(file,files.get(file).subarray(0,a.size));s.status(i,C.OK)})
    .on("FSTAT", (i, h) => {
      const a = handles.get(h.toString());
      if (a) s.attrs(i, attrs(a.p));
      else s.status(i, C.FAILURE);
    })
    .on("STAT", (i, p) => (files.has(p) || p === "/" || p === "/docs" ? s.attrs(i, attrs(p)) : s.status(i, C.NO_SUCH_FILE)))
    .on("LSTAT", (i, p) => (files.has(p) || p === "/" || p === "/docs" ? s.attrs(i, attrs(p)) : s.status(i, C.NO_SUCH_FILE)))
    .on("CLOSE", (i, h) => {
      handles.delete(h.toString());
      s.status(i, C.OK);
    })
    .on("error", () => {});
}
async function start() {
  const target = pair(),
    jump = pair(),
    user = pair(),
    allowed = utils.parseKey(user.public),
    password = crypto.randomBytes(24).toString("hex");
  const gate = { jump: null, dynamic: null, challenge: false };
  const files = new Map([["/welcome.txt", Buffer.from("Portico QA / привет / 测试\n", "utf8")]]);
  const servers = [],
    clients = new Set();
  const telemetry = { methods: [], shells: { target: 0, jump: 0 }, queries: [], remoteRequests: [] };
  const echo = net.createServer((s) => {
    s.on("error", () => {});
    s.on("data", (d) => s.write(d));
  });
  servers.push(echo);
  const echoPort = await listen(echo);
  const remotePort = await free();
  let targetPort;
  function make(key, role) {
    const server = new Server({ hostKeys: [key.private] }, (c) => {
      clients.add(c);
      c.on("error", () => {});
      c.on("close", () => clients.delete(c));
      c.on("authentication", (a) => {
        if (a.username !== "fixture") return a.reject();
        if (gate.challenge) {
          if (a.method !== "keyboard-interactive") return a.reject(["keyboard-interactive"]);
          return a.prompt([{ prompt: "One-time code:", echo: false }], (answers) => {
            if (answers.length === 1 && answers[0] === "qa-answer") {
              telemetry.methods.push("target:otp");
              a.accept();
            } else a.reject();
          });
        }
        let ok =
          (a.method === "password" && a.password === password) ||
          (a.method === "publickey" &&
            a.key.algo === allowed.type &&
            a.key.data.equals(allowed.getPublicSSH()) &&
            (!a.signature || allowed.verify(a.blob, a.signature, a.hashAlgo)));
        if (ok) {
          telemetry.methods.push(role + ":" + a.method);
          a.accept();
        } else a.reject(["password", "publickey"]);
      });
      c.on("session", (accept) => {
        const se = accept();
        se.on("pty", (ok) => ok?.());
        se.on("window-change", (ok) => ok?.());
        se.on("shell", (ok) => {
          const ch = ok();
          telemetry.shells[role]++;
          ch.on("error", () => {});
          ch.write("QA READY\r\n");
          ch.on("data", (b) => {
            if (b.toString().trim() === "PING") {
              telemetry.queries.push(role);
              ch.write("QA PONG\r\n");
            }
          });
        });
        se.on("sftp", (ok) => fileService(ok(), files));
      });
      c.on("tcpip", (accept, reject, info) => {
        const port = Number(info.destPort);
        if (
          info.destIP !== HOST ||
          !((role === "jump" && port === targetPort) || (role === "target" && port === echoPort))
        )
          return reject();
        const serve = () => {
          if (!clients.has(c)) return;
          const chan = accept();
          if (chan) bridge(chan, net.connect(port, HOST));
        };
        if (role === "jump" && gate.jump) gate.jump(serve);
        else if (role === "target" && gate.dynamic) gate.dynamic(serve);
        else serve();
      });
      c.on("request", (ok, deny, name, info) => {
        if (!ok) return;
        if (role !== "target" || info.bindAddr !== HOST || Number(info.bindPort) !== remotePort)
          return deny();
        telemetry.remoteRequests.push(name);
        if (name === "tcpip-forward") {
          const listener = net.createServer((s) => {
            s.on("error", () => {});
            c.forwardOut(HOST, remotePort, HOST, s.remotePort, (e, ch) => {
              if (e) s.destroy();
              else bridge(s, ch);
            });
          });
          servers.push(listener);
          listener.on("error", () => deny());
          listener.listen(remotePort, HOST, () => ok());
          c.on("close", () => {
            if (listener.listening) listener.close();
          });
          c.qaRemote = listener;
        } else if (name === "cancel-tcpip-forward") {
          if (c.qaRemote?.listening) c.qaRemote.close();
          ok();
        } else deny();
      });
    });
    servers.push(server);
    return server;
  }
  targetPort = await listen(make(target, "target"));
  const jumpPort = await listen(make(jump, "jump"));
  const pins = {};
  for (const [p, k] of [
    [targetPort, target],
    [jumpPort, jump],
  ])
    pins[`${HOST}:${p}`] = utils.parseKey(k.public).getPublicSSH().toString("base64");
  return {
    HOST,
    targetPort,
    jumpPort,
    echoPort,
    remotePort,
    gate,
    pins,
    userKey: user.private,
    password,
    files,
    telemetry,
    free,
    close() {
      for (const c of clients) c.end();
      for (const s of servers)
        try {
          s.close();
        } catch {}
    },
  };
}
module.exports = { start };
