import { createServer, type Server, type Socket } from "node:net";
import { randomUUID, type X509Certificate } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { app, dialog, type BrowserWindow } from "electron";
import type { Client } from "ssh2";
import { handle } from "../security/ipcGuard";
import type { Profiles } from "../profiles";
import { actions, elevated, valid, Fault, fail, type SudoMode, type Action } from "./catalog";
import { challenge, eq, hex, proof, receive, send } from "./wire";
import { diagnostic, openSaved } from "./ssh";
import { enrollment, helperAction } from "./elevation";
import { invitationDirectory } from "./privateDir";
import {runTask,taskChannel} from './task';
interface Grant {
  id: string;
  stamp: string;
  alias: string;
  expires: number;
  mode: SudoMode;
  ca?: X509Certificate;
  ctrl: AbortController;
  listener: Server;
  endpoint: string;
  dir: string;
  invitation: string;
  token: string;
  sockets: Set<Socket>;
  owner?: Socket;
  conn?: { id: string; client: Client };
  timer?: NodeJS.Timeout;
}
export function registerAgents(profiles: Profiles, window: () => BrowserWindow | null) {
  let g: Grant | undefined,
    issuing = false,
    epoch = 0;
  const history: { event: string; time: string }[] = [];
  const note = (event: string) => {
    history.push({ event, time: new Date().toISOString() });
    if (history.length > 16) history.shift();
  };
  const owner = () => {
    const w = window();
    if (!w || w.isDestroyed()) throw new Fault("desktop_unavailable");
    return w;
  };
  const revoke = () => {
    ++epoch;
    const a = g;
    g = undefined;
    if (!a) return;
    clearTimeout(a.timer);
    a.ctrl.abort();
    a.conn?.client.destroy();
    for (const s of a.sockets) s.destroy();
    try {
      a.listener.close();
    } catch {}
    try {
      fs.rmSync(a.invitation, { force: true });
      fs.rmSync(a.dir, { recursive: true, force: true });
    } catch {}
    a.token = "";
    note("Access ended");
  };
  profiles.onCommit(() => {
    if (g && profiles.agentStamp(g.id) !== g.stamp) revoke();
  });
  const assertGrant = (a: Grant) => {
    if (
      a !== g ||
      a.ctrl.signal.aborted ||
      Date.now() >= a.expires ||
      profiles.agentStamp(a.id) !== a.stamp
    ) {
      if (a === g) revoke();
      throw new Fault("revoked");
    }
    owner();
  };
  const approve = async (message: string, detail: string, signal?: AbortSignal) => {
    const w = owner();
    const r = await dialog.showMessageBox(w, {
      type: "warning",
      title: "Portico Agent access",
      message,
      detail,
      buttons: ["Deny", "Allow once"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      ...(signal ? { signal } : {}),
    });
    return r.response === 1 && !w.isDestroyed();
  };
  async function dispatch(a: Grant, name: string, v: Record<string, string>) {
    assertGrant(a);
    if (!valid(name, v)) throw new Fault("invalid_request");
    const caps = actions.filter((x) => !elevated(x) || a.mode !== "off");
    if (name === "sessions_list")
      return { sessions: [{ id: a.alias, name: "Shared SSH session", protocol: "ssh", actions: caps, taskApproval: a.mode === "task-login" }] };
    if (name === "connection_open") {
      if (v.sessionId !== a.alias) fail("not_authorized");
      if (!a.conn) {
        const cfg = await profiles.run(() => {
          assertGrant(a);
          return profiles.forConnection(a.id, "ssh");
        });
        assertGrant(a);
        const c = await openSaved(cfg, a.ctrl.signal);
        try {
          assertGrant(a);
        } catch (e) {
          c.destroy();
          throw e;
        }
        const active = { id: randomUUID(), client: c };
        a.conn = active;
        c.once("close", () => {
          if (a.conn === active) a.conn = undefined;
        });
        note("SSH connected");
      }
      return { connectionId: a.conn.id, state: "connected" };
    }
    const conn = a.conn;
    if (!conn || conn.id !== v.connectionId) throw new Fault("not_authorized");
    if (name === "connection_close") {
      a.conn = undefined;
      conn.client.destroy();
      note("SSH closed");
      return { closed: true };
    }
    if(name==='task_run'){
      if(a.mode!=='task-login')fail('not_authorized');
      const guard=()=>{assertGrant(a);if(a.conn!==conn)fail('connection_lost');};
      const m=profiles.snapshot().sessions.find(r=>r.id===a.id)!;
      return runTask(v.commands,preview=>approve('Run this exact task once?',`Target: ${JSON.stringify(m.cfg.host)}:${m.cfg.port}\nEach row is one executable and its literal arguments. Stop on failure; prior changes are not rolled back.\n${preview}`,a.ctrl.signal),guard,p=>taskChannel(conn.client,p,()=>profiles.run(()=>{guard();return profiles.sudoInput(a.id,a.stamp,false)}),guard,a.ctrl.signal));
    }
    const action = v.action as Action;
    if (!caps.includes(action)) fail("not_authorized");
    const guard = () => {
      assertGrant(a);
      if (a.conn !== conn) fail("connection_lost");
    };
    if (elevated(action)) {
      const m = profiles.snapshot().sessions.find((r) => r.id === a.id)!;
      if (
        !(await approve(
          "Allow this sudo diagnostic once?",
          `${action}\nSaved profile: ${JSON.stringify(m.name)}\nTarget: ${m.cfg.username}@${m.cfg.host}:${m.cfg.port}\nMode: ${a.mode}\nOnly the displayed, built-in diagnostic will run.`,
          a.ctrl.signal,
        ))
      ) {
        note("Sudo denied");
        fail("approval_denied");
      }
      guard();
    }
    guard();
    note("Started " + action);
    try {
      const result =
        elevated(action) && a.ca
          ? await helperAction(
              conn.client,
              action,
              a.ca,
              () =>
                profiles.run(() => {
                  guard();
                  return profiles.sudoInput(a.id, a.stamp, a.mode === "separate");
                }),
              guard,
              a.ctrl.signal,
            )
          : await diagnostic(conn.client, action, a.ctrl.signal);
      guard();
      note("Completed " + action);
      return { action, result };
    } catch (e) {
      note("Failed " + action);
      throw e;
    }
  }
  const state = () => ({
    active: !!g,
    connected: !!g?.owner,
    ssh: !!g?.conn,
    expires: g?.expires ?? 0,
    id: g?.id ?? null,
    mode: g?.mode ?? "off",
    invitation: g?.invitation ?? null,
    bridge: path.resolve(__dirname, "mcp.cjs"),
    history: [...history],
  });
  handle("agentAdmin:state", () => state());
  handle("agentAdmin:revoke", () => {
    revoke();
    return state();
  });
  handle("agentAdmin:separate", async (_e, id, value) => {
    if (typeof id !== "string" || typeof value !== "string") fail("invalid_request");
    await profiles.run(() => profiles.setSudoCredential(id, value));
    return { saved: !!value };
  });
  handle("agentAdmin:share", async (_e, id, mode: SudoMode, pem, minutes) => {
    if (g || issuing) throw new Fault("revoke_existing_access_first");
    if (
      typeof id !== "string" ||
      !["off", "noninteractive", "login", "separate", "task-login"].includes(mode) ||
      ![5, 15, 30].includes(minutes)
    )
      throw new Fault("invalid_request");
    const stamp = profiles.agentStamp(id);
    if (!stamp || (mode === "separate" && !profiles.hasSudoCredential(id)))
      throw new Fault("eligible_credential_required");
    const ca = mode === "login" || mode === "separate" ? enrollment(pem) : undefined;
    const m = profiles.snapshot().sessions.find((s) => s.id === id)!;
    const version = ++epoch;
    issuing = true;
    try {
      if (
        !(await approve(
          "Share one saved SSH session?",
          `Profile: ${JSON.stringify(m.name)}\nTarget: ${m.cfg.username}@${m.cfg.host}:${m.cfg.port}\nExpires in ${minutes} minutes. Sudo: ${mode}.\n${ca ? "Helper SHA-256: " + ca.fingerprint256 + "\n" : ""}A single local MCP client can use the fixed diagnostics. Each privileged task requires approval. Task mode is for a known password-only sudo policy, not MFA.`,
        ))
      )
        throw new Fault("approval_denied");
      if (version !== epoch || profiles.agentStamp(id) !== stamp) throw new Fault("profile_changed");
      owner();
      const dir = invitationDirectory(app.getPath("userData"));
      const alias = randomUUID(),
        endpoint =
          process.platform === "win32"
            ? `\\\\.\\pipe\\portico-agent-${randomUUID()}`
            : path.join(dir, "agent.sock");
      const a: Grant = {
        id,
        stamp,
        alias,
        mode,
        ca,
        expires: Date.now() + minutes * 60000,
        ctrl: new AbortController(),
        listener: createServer(),
        dir,
        endpoint,
        invitation: path.join(dir, "pair.json"),
        token: challenge(),
        sockets: new Set(),
      };
      g = a;
      try {
        a.listener.maxConnections = 8;
        a.listener.on("connection", (s) => {
          if (a !== g || a.owner || a.sockets.size >= 8) {
            s.destroy();
            return;
          }
          a.sockets.add(s);
          s.on("error", () => {});
          s.once("close", () => {
            a.sockets.delete(s);
            if (a.owner === s) revoke();
          });
          s.setTimeout(3500, () => s.destroy());
          const n = challenge();
          send(s, { v: 1, nonce: n });
          let live = false,
            busy = false;
          receive(s, (v) => {
            if (!live) {
              assertGrant(a);
              if (a.owner || !hex(v.nonce) || !eq(v.proof, proof(a.token, "client", n, v.nonce))) {
                s.destroy();
                return;
              }
              // Consume the invitation atomically in this main-process event loop; bind future calls to this socket only.
              if (fs.existsSync(a.invitation)) fs.unlinkSync(a.invitation);
              a.owner = s;
              send(s, { proof: proof(a.token, "server", n, v.nonce) });
              a.token = "";
              live = true;
              s.setTimeout(0);
              note("MCP client paired");
              return;
            }
            if (!Number.isSafeInteger(v.id) || v.id < 1) {
              s.destroy();
              return;
            }
            const reply = (obj: unknown) => send(s, { id: v.id, ...(obj as object) });
            if (busy) {
              reply({ error: "busy" });
              return;
            }
            busy = true;
            dispatch(a, v.name, v.args)
              .then(
                (result) => reply({ result }),
                (e) => reply({ error: e instanceof Fault ? e.message : "operation_unavailable" }),
              )
              .finally(() => {
                busy = false;
              });
          });
        });
        await new Promise<void>((res, rej) => {
          a.listener.once("error", rej);
          a.listener.listen(endpoint, () => {
            a.listener.removeListener("error", rej);
            a.listener.on("error", () => {
              if (g === a) revoke();
            });
            res();
          });
        });
        assertGrant(a);
        if (process.platform !== "win32") fs.chmodSync(endpoint, 0o600);
        fs.writeFileSync(a.invitation, JSON.stringify({ v: 1, endpoint, token: a.token }), {
          mode: 0o600,
          flag: "wx",
        });
        a.timer = setTimeout(
          () => {
            if (g === a) revoke();
          },
          Math.max(1, a.expires - Date.now()),
        );
        a.timer.unref();
        note("Share created");
        return state();
      } catch (e) {
        if (g === a) revoke();
        throw e;
      }
    } finally {
      issuing = false;
    }
  });
  return revoke;
}
