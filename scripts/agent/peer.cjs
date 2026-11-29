const { Server, utils } = require("ssh2"),
  { randomBytes } = require("node:crypto");
exports.fixture = async () => {
  const k = utils.generateKeyPairSync("ed25519"),
    u = "qa-login-" + randomBytes(7).toString("hex"),
    p = randomBytes(30).toString("hex"),
    counts = { auth: 0, shell: 0, pty: 0, exec: 0, stdin: 0 },
    clients = new Set();
  let mode = "ok";
  const srv = new Server({ hostKeys: [k.private] }, (c) => {
    clients.add(c);
    c.on("error", () => {});
    c.once("close", () => clients.delete(c));
    c.on("authentication", (a) => {
      if (a.method === "password" && a.username === u && a.password === p) {
        counts.auth++;
        a.accept();
      } else a.reject(["password"]);
    });
    c.on("session", (yes) => {
      const se = yes();
      se.on("shell", (_y, n) => {
        counts.shell++;
        n();
      });
      se.on("pty", (_y, n) => {
        counts.pty++;
        n();
      });
      se.on("exec", (yes, no, { command }) => {
        counts.exec++;
        const s = yes();
        s.on("error", () => {});
        s.on("data", (d) => {
          counts.stdin += d.length;
        });
        let txt,
          code = 0;
        switch (command) {
          case "/usr/bin/uname -s":
            txt = mode === "dirty" ? u + " " + p + "\n" : "Linux\n";
            break;
          case "/usr/bin/cat /proc/uptime":
            txt = "100.05 10.01\n";
            break;
          case "LC_ALL=C /usr/bin/df --output=pcent /":
            txt = "Use%\n 12%\n";
            break;
          case "/usr/bin/sudo -n -N -- /usr/bin/id -u":
            txt = "0\n";
            break;
          default:
            code = 1;
            txt = "";
        }
        s.stderr.write("ignored " + u + " " + p + "\n");
        s.write(txt);
        s.exit(code);
        s.end();
      });
    });
  });
  await new Promise((r, j) => {
    srv.once("error", j);
    srv.listen(0, "127.0.0.1", r);
  });
  return {
    host: "127.0.0.1",
    port: srv.address().port,
    user: u,
    password: p,
    key: utils.parseKey(k.public).getPublicSSH().toString("base64"),
    counts,
    dirty: (x) => {
      mode = x ? "dirty" : "ok";
    },
    close: () => {
      for (const c of clients) c.end();
      srv.close();
    },
  };
};
