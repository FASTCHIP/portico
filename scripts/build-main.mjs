import * as esbuild from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  target: "node22",
  define: { __PORTICO_DEV__: "false" },
  format: "cjs",
  sourcemap: false,
  external: ["electron", "node-pty", "ssh2"],
  logLevel: "info",
};

await esbuild.build({ ...common, entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.js" });
await esbuild.build({ ...common, entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.js" });
await esbuild.build({
  ...common,
  entryPoints: ["electron/agent/stdio.ts"],
  outfile: "dist-electron/mcp.cjs",
  external: ["@modelcontextprotocol/sdk/*"],
});
