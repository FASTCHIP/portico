// Fixtures only: UI screenshot before any profile/paths shown, and one QA account rotation inside an owned VM.
const fs = require("node:fs"),
  path = require("node:path"),
  net = require("node:net"),
  assert = require("node:assert/strict");
const { Client } = require("ssh2");
exports.picture = async (w, out) => {
  w.debugger.attach("1.3");
  try {
    const { data } = await w.debugger.sendCommand("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const b = Buffer.from(data, "base64");
    assert(b.length > 2000);
    fs.writeFileSync(path.join(out, "agent-access.png"), b);
  } finally {
    w.debugger.detach();
  }
};
exports.badPair = async (file) => {
  const { endpoint } = JSON.parse(fs.readFileSync(file));
  return new Promise((resolve, reject) => {
    const s = net.connect(endpoint);
    let reply = false;
    s.on("error", () => {});
    s.setTimeout(2000, () => {
      s.destroy();
      reject(Error("untrusted socket did not close"));
    });
    s.once("data", () => {
      s.write(JSON.stringify({ nonce: "1".repeat(64), proof: "0".repeat(64) }) + "\n");
      s.once("data", () => {
        reply = true;
      });
    });
    s.once("close", () => resolve(!reply && fs.existsSync(file)));
  });
};
exports.rotate = async (dir, f, p) => {
  assert(
    /^pqa[0-9a-f]{10}$/.test(f.user) &&
      f.host === "127.0.0.1" &&
      fs.existsSync(path.join(dir, "qa-overlay.qcow2")) &&
      /^[a-zA-Z0-9-]+$/.test(p),
  );
  const c = new Client();
  try {
    await new Promise((r, j) => {
      c.on("error", j);
      c.once("ready", r);
      c.connect({
        host: "127.0.0.1",
        port: f.port,
        username: "root",
        privateKey: fs.readFileSync(path.join(dir, "qa-key")),
        authHandler: ["publickey"],
        hostVerifier: (k) => k.toString("base64") === f.key,
        readyTimeout: 6000,
      });
    });
    await new Promise((r, j) =>
      c.exec("/usr/sbin/chpasswd", { pty: false }, (e, s) => {
        if (e) return j(e);
        s.stderr.resume();
        s.resume();
        s.once("error", j);
        s.once("close", (n) => (n === 0 ? r() : j(Error("QA rotation failed"))));
        s.end(f.user + ":" + p + "\n");
      }),
    );
  } finally {
    c.destroy();
  }
};
