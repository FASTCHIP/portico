const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { buildSync } = require("esbuild");
const Module = require("node:module");
function compiled(rel) {
  const m = new Module(__filename, module);
  m.filename = __filename;
  m.paths = module.paths;
  m._compile(
    buildSync({
      entryPoints: [path.resolve(__dirname, "../..", rel)],
      platform: "node",
      format: "cjs",
      bundle: true,
      write: false,
    }).outputFiles[0].text,
    __filename,
  );
  return m.exports;
}
test("actual MCP surface: exact fixed tools and opaque identifiers", () => {
  const p = compiled("electron/agent/catalog.ts");
  assert.deepEqual(
    p.tools.map((t) => t.name),
    ["sessions_list", "connection_open", "connection_close", "action_run", "task_run"],
  );
  const u = "185809fe-19a9-4a18-8cb3-a03846152516";
  assert.equal(p.valid("connection_open", { sessionId: u }), true);
  for (const x of [
    { sessionId: u, username: "x" },
    { sessionId: u, password: "x" },
    { sessionId: u, host: "other" },
    { sessionId: "saved-id" },
  ])
    assert.equal(p.valid("connection_open", x), false);
  for (const a of ["ssh_exec", "approve", "export", "sudo"]) assert.equal(p.valid(a, {}), false);
  for (const x of [
    { connectionId: u, action: "sudo.uid", argv: [] },
    { connectionId: u, action: "sh" },
    { connectionId: u, action: "sudo.uid", token: "x" },
  ])
    assert.equal(p.valid("action_run", x), false);
});
test("catalog does not relay arbitrary output or UID, uname, passwords and labels as strings", () => {
  const p = compiled("electron/agent/catalog.ts");
  assert.deepEqual(p.project("system.uptime", "10.25 69.50\n"), { uptimeSeconds: 10 });
  assert.deepEqual(p.project("system.kernel", "Linux\n"), { kernel: "Linux" });
  assert.deepEqual(p.project("sudo.uid", "0\n"), { elevated: true });
  for (const s of ["operator", "0\nsecret", "1", "00", "Password:"])
    assert.throws(() => p.project("sudo.uid", s));
  assert.throws(() => p.project("system.kernel", "Linux\nsecret"));
  assert.throws(() => p.project("system.uptime", "99.0 70.0\nsecret"));
});
