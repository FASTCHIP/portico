// Own the loopback listener before we launch a privileged development window.
import { createServer } from "vite";
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const server = await createServer({ server: { host: "127.0.0.1", port: 5199, strictPort: true } });
await server.listen();
try {
  const options = {
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    external: ["electron", "node-pty", "ssh2"],
  };
  await build({
    ...options,
    entryPoints: ["electron/main.ts"],
    define: { __PORTICO_DEV__: "true" },
    outfile: "dist-dev/main.js",
  });
  await build({ ...options, entryPoints: ["electron/preload.ts"], outfile: "dist-dev/preload.js" });
  await build({
    ...options,
    entryPoints: ["electron/agent/stdio.ts"],
    outfile: "dist-dev/mcp.cjs",
    external: ["@modelcontextprotocol/sdk/*"],
  });
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
  const child = spawn(require("electron"), ["dist-dev/main.js"], { env, stdio: "inherit" });
  process.once("SIGINT", () => child.kill());
  process.once("SIGTERM", () => child.kill());
  process.exitCode = await new Promise((res, rej) => {
    child.once("exit", (code) => res(code ?? 1));
    child.once("error", rej);
  });
} finally {
  await server.close();
}
