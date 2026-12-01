// The test invokes the registered handler directly, not the preload wrapper.
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  path = require("node:path");
const { buildSync } = require("esbuild"),
  Module = require("node:module");
test("main rejects every legacy secret-export option before a dialog, disk access or decryption", async () => {
  const handlers = new Map();
  let dialogs = 0,
    dbCalls = 0;
  const code = buildSync({
    entryPoints: [path.join(__dirname, "../../electron/profileIpc.ts")],
    write: false,
    bundle: true,
    platform: "node",
    format: "cjs",
    external: [
      "electron",
      "./profiles",
      "./security/ipcGuard",
      "./ssh",
      "./telnet",
      "./putty",
      "./mobaBookmarks",
    ],
  }).outputFiles[0].text;
  const m = new Module(__filename, module);
  m.paths = module.paths;
  const req = m.require.bind(m);
  m.require = (k) =>
    ({
      electron: {
        app: { getPath: () => "." },
        dialog: {
          async showSaveDialog() {
            dialogs++;
            return { canceled: true };
          },
        },
      },
      "./profiles": {
        Profiles: class {
          run() {
            dbCalls++;
            throw Error("unexpected vault access");
          }
        },
      },
      "./security/ipcGuard": { handle: (k, f) => handlers.set(k, f), on() {} },
      "./ssh": {},
      "./telnet": {},
      "./putty": {},
      "./mobaBookmarks": {},
    })[k] ?? req(k);
  m._compile(code, __filename);
  m.exports.registerProfiles(
    () => ({ isDestroyed: () => false }),
    () => {},
  );
  for (const arg of [true, false, undefined, { includeSecrets: true }, "true"])
    await assert.rejects(handlers.get("profiles:export")({}, arg), /Экспорт секретов/);
  assert.equal(dialogs, 0);
  assert.equal(dbCalls, 0);
  assert.deepEqual(await handlers.get("profiles:export")({}), { canceled: true });
  assert.equal(dialogs, 1);
  assert.equal(dbCalls, 0);
});
