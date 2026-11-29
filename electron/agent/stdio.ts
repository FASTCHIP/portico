import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { readFileSync, statSync } from "node:fs";
import { connect, type Socket } from "node:net";
import * as path from "node:path";
import { tools, valid } from "./catalog";
import { challenge, hex, proof, eq, receive, send } from "./wire";
// No Electron, ssh2, user profile DB, renderer interface or OS vault in this process.
const file = process.argv[2];
const pending = new Map<number, (v: any) => void>();
let sock: Socket | undefined,
  opening: Promise<Socket> | undefined,
  serial = 0;
function channel() {
  if (opening) return opening;
  opening = new Promise<Socket>((res, rej) => {
    if (typeof file !== "string" || !path.isAbsolute(file) || statSync(file).size > 4096) throw Error();
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (
      data.v !== 1 ||
      !hex(data.token) ||
      typeof data.endpoint !== "string" ||
      (process.platform === "win32"
        ? !/^\\\\\.\\pipe\\portico-agent-[a-f0-9-]{36}$/.test(data.endpoint)
        : data.endpoint !== path.join(path.dirname(file), "agent.sock"))
    )
      throw Error();
    const s = connect(data.endpoint);
    sock = s;
    s.on("error", () => {});
    s.once("close", () => {
      rej(Error());
      for (const f of pending.values()) f({ error: "access_ended" });
      pending.clear();
    });
    s.setTimeout(3500, () => s.destroy());
    let step = 0,
      n = "",
      mine = challenge();
    receive(s, (v) => {
      if (step === 0) {
        if (v.v !== 1 || !hex(v.nonce)) throw Error();
        n = v.nonce;
        send(s, { nonce: mine, proof: proof(data.token, "client", n, mine) });
        step = 1;
      } else if (step === 1) {
        if (!eq(v.proof, proof(data.token, "server", n, mine))) throw Error();
        data.token = "";
        s.setTimeout(0);
        step = 2;
        res(s);
      } else {
        pending.get(v.id)?.(v);
        pending.delete(v.id);
      }
    });
  });
  return opening;
}
const server = new Server({ name: "portico", version: "0.1.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
const result = (v: unknown, bad = false) => ({
  content: [{ type: "text" as const, text: JSON.stringify(v) }],
  isError: bad,
});
server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
  const name = req.params.name,
    args = req.params.arguments ?? {};
  if (!valid(name, args)) return result({ error: "invalid_request" }, true);
  if (pending.size >= 4) return result({ error: "busy" }, true);
  try {
    const s = await channel();
    if (s.destroyed || extra.signal.aborted) return result({ error: "access_ended" }, true);
    const id = ++serial;
    const v = await new Promise<any>((resolve) => {
      const stop = () => s.destroy();
      extra.signal.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(stop, 85000);
      pending.set(id, (v) => {
        clearTimeout(timer);
        extra.signal.removeEventListener("abort", stop);
        resolve(v);
      });
      send(s, { id, name, args });
    });
    return v.error ? result({ error: v.error }, true) : result(v.result);
  } catch {
    return result({ error: "pairing_unavailable" }, true);
  }
});
process.stdin.once("end", () => sock?.destroy());
server.onclose = () => sock?.destroy();
server.connect(new StdioServerTransport()).catch(() => {
  sock?.destroy();
  process.exitCode = 1;
});
