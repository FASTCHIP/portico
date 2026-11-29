import { Client, type ClientChannel } from "ssh2";
import { matchesPinnedKey } from "../ssh";
import type { SshConfig, SshTarget } from "../ssh";
import { commands, elevated, fail, Fault, project, type Action } from "./catalog";
// Agent channels never enter the human terminal/tunnel registry and cannot request a PTY.
export async function openSaved(cfg: SshConfig, signal: AbortSignal): Promise<Client> {
  const clients = new Set<Client>();
  const abort = () => {
    for (const c of clients) c.destroy();
  };
  const ensure = () => {
    if (signal.aborted) fail("revoked");
  };
  ensure();
  signal.addEventListener("abort", abort, { once: true });
  let pinFailed = false;
  const connect = (t: SshTarget, sock?: ClientChannel) =>
    new Promise<Client>((resolve, reject) => {
      ensure();
      if (t.auth !== "password" || !t.password) throw new Fault("unsupported_profile");
      const c = new Client();
      clients.add(c);
      c.on("error", () => {});
      c.once("close", () => reject(Error()));
      c.once("error", reject);
      c.once("ready", () => resolve(c));
      c.connect({
        ...(sock ? { sock } : { host: t.host, port: t.port }),
        username: t.username,
        password: t.password,
        authHandler: ["password"],
        tryKeyboard: false,
        agentForward: false,
        readyTimeout: 10000,
        keepaliveInterval: 10000,
        hostVerifier: (key: Buffer) => {
          const ok = !signal.aborted && matchesPinnedKey(t.host, t.port, key);
          if (!ok) pinFailed = true;
          return ok;
        },
      });
    });
  try {
    let sock: ClientChannel | undefined;
    if (cfg.jump) {
      const j = await connect(cfg.jump);
      ensure();
      sock = await new Promise<ClientChannel>((res, rej) => {
        const close = () => rej(Error());
        j.once("close", close);
        j.forwardOut("127.0.0.1", 0, cfg.host, cfg.port, (e, s) => {
          j.removeListener("close", close);
          if (e) rej(e);
          else res(s);
        });
      });
    }
    ensure();
    const target = await connect(cfg, sock);
    ensure();
    target.once("close", () => {
      signal.removeEventListener("abort", abort);
      abort();
    });
    return target;
  } catch (e) {
    signal.removeEventListener("abort", abort);
    abort();
    throw e instanceof Fault
      ? e
      : new Fault(
          signal.aborted ? "revoked" : pinFailed ? "host_key_not_trusted" : "ssh_auth_or_connection_failed",
        );
  }
}
export function diagnostic(c: Client, a: Action, signal: AbortSignal) {
  return new Promise<Record<string, number | string | boolean>>((res, rej) => {
    let ch: ClientChannel | undefined,
      done = false,
      count = 0,
      out: Buffer[] = [];
    let exit: number | undefined;
    const finish = (e?: Fault, value?: Record<string, number | string | boolean>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      c.removeListener("close", lost);
      ch?.destroy();
      out = [];
      e ? rej(e) : res(value!);
    };
    const stop = () => finish(new Fault("revoked")),
      lost = () => finish(new Fault("connection_lost"));
    const timer = setTimeout(() => finish(new Fault("timed_out")), 10000);
    signal.addEventListener("abort", stop, { once: true });
    c.once("close", lost);
    if (signal.aborted) return stop();
    c.exec(commands[a], { pty: false }, (e, s) => {
      if (e) return finish(new Fault("action_unavailable"));
      if (done) {
        s.destroy();
        return;
      }
      ch = s;
      const take = (d: Buffer, keep: boolean) => {
        count += d.length;
        if (count > 4096) return finish(new Fault("invalid_result"));
        if (keep) out.push(Buffer.from(d));
      };
      s.on("error", lost);
      s.on("data", (d: Buffer) => take(d, true));
      s.stderr.on("data", (d: Buffer) => take(d, false));
      s.once("exit", (n: number) => {
        exit = n;
      });
      s.once("close", (n?: number) => {
        if (done) return;
        if ((exit ?? n) !== 0)
          return finish(new Fault(elevated(a) ? "sudo_not_permitted_or_auth_required" : "action_failed"));
        try {
          finish(undefined, project(a, Buffer.concat(out).toString("utf8")));
        } catch {
          finish(new Fault("invalid_result"));
        }
      });
      s.end();
    });
  });
}
