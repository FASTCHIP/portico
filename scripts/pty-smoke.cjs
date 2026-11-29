// PTY smoke test: spawn the default shell, run a marker command, verify output.
const pty = require("node-pty");
const os = require("os");
const shell = process.platform === "win32" ? "powershell.exe" : process.env.SHELL || "/bin/bash";
const args = process.platform === "win32" ? ["-NoLogo", "-Command", "echo PTY_OK_12345; exit"] : ["-c", "echo PTY_OK_12345"];
const p = pty.spawn(shell, args, { name: "xterm-256color", cols: 80, rows: 24, cwd: os.homedir(), env: process.env });
let out = "";
const timer = setTimeout(() => { console.log("TIMEOUT. got:", JSON.stringify(out.slice(0, 300))); p.kill(); process.exit(1); }, 15000);
p.onData((d) => { out += d; });
p.onExit(({ exitCode }) => {
  clearTimeout(timer);
  const ok = out.includes("PTY_OK_12345");
  console.log(ok ? "PTY_TEST_PASS" : "PTY_TEST_FAIL", "exit=", exitCode, "bytes=", out.length);
  process.exit(ok ? 0 : 1);
});