import { connect, checkServerIdentity, type TLSSocket } from "node:tls";
import { randomBytes, X509Certificate } from "node:crypto";
import type { Client, ClientChannel } from "ssh2";
import { Fault, type Action } from "./catalog";
export function enrollment(text: unknown) {
  if (
    typeof text !== "string" ||
    text.length > 8192 ||
    !/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----\s*$/.test(text) ||
    text.split("BEGIN CERTIFICATE").length !== 2
  )
    throw new Fault("invalid_helper_certificate");
  const c = new X509Certificate(text);
  if (c.checkHost("portico-sudo.invalid", { wildcards: false }) !== "portico-sudo.invalid")
    throw new Fault("invalid_helper_certificate");
  return c;
}
// An authenticated private auth channel, NOT an exec stream. No stdout, shell or prompts from the server enter MCP.
export function helperAction(
  client: Client,
  action: Action,
  ca: X509Certificate,
  read: () => Promise<string>,
  guard: () => void,
  signal: AbortSignal,
) {
  return new Promise<Record<string, boolean>>((res, rej) => {
    let socket: TLSSocket | undefined,
      raw: ClientChannel | undefined,
      done = false,
      asked = false,
      processing = false,
      buf = "";
    const nonce = randomBytes(24).toString("hex");
    const end = (code?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      client.removeListener("close", lost);
      socket?.destroy();
      raw?.destroy();
      code
        ? rej(new Fault(code))
        : res(action === "sudo.uid" ? { elevated: true } : { configurationValid: true });
    };
    const stop = () => end("revoked"),
      lost = () => end("helper_unavailable");
    const timer = setTimeout(() => end("helper_timed_out"), 18000);
    client.once("close", lost);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) return stop();
    client.openssh_forwardOutStreamLocal("/run/portico-sudo.sock", (e, s) => {
      if (done) {
        s?.destroy();
        return;
      }
      if (e) return lost();
      raw = s;
      s.on("error", lost);
      try {
        guard();
        socket = connect({
          socket: s,
          servername: "portico-sudo.invalid",
          ca: ca.toString(),
          rejectUnauthorized: true,
          minVersion: "TLSv1.3",
          maxVersion: "TLSv1.3",
          ALPNProtocols: ["portico-sudo/1"],
          checkServerIdentity: (host, cert) =>
            checkServerIdentity(host, cert) || (!cert.raw.equals(ca.raw) ? Error("wrong pin") : undefined),
        });
      } catch {
        return lost();
      }
      const t = socket;
      t.on("error", lost);
      t.on("close", () => {
        if (!done) lost();
      });
      t.once("secureConnect", () => {
        try {
          guard();
          if (
            !t.authorized ||
            t.alpnProtocol !== "portico-sudo/1" ||
            !t.getPeerCertificate().raw?.equals(ca.raw)
          )
            return lost();
          t.write(JSON.stringify({ v: 1, action, nonce }) + "\n");
        } catch {
          stop();
        }
      });
      t.on("data", async (chunk: Buffer) => {
        if (done) return;
        if (processing) return end("invalid_helper_reply");
        buf += chunk.toString("ascii");
        if (buf.length > 512) return end("invalid_helper_reply");
        if (!buf.includes("\n")) return;
        processing = true;
        try {
          guard();
          const line = buf;
          buf = "";
          if (!line.endsWith("\n") || line.indexOf("\n") !== line.length - 1) throw Error();
          if (line === `OK ${nonce}\n`) return end();
          if (line === `DENY ${nonce}\n`) return end("sudo_not_permitted_or_auth_required");
          if (line !== `NEED ${nonce}\n` || asked) throw Error();
          asked = true;
          const pw = await read();
          guard();
          if (done || !pw || Buffer.byteLength(pw) > 480 || /[\0\r\n]/.test(pw))
            return end("credential_unavailable");
          // Binary length + secret. Never an argument/environment variable or remote command input.
          const frame = Buffer.alloc(2 + Buffer.byteLength(pw));
          frame.writeUInt16BE(frame.length - 2);
          frame.write(pw, 2, "utf8");
          t.write(frame, () => frame.fill(0));
        } catch {
          end(signal.aborted ? "revoked" : "invalid_helper_reply");
        } finally {
          processing = false;
        }
      });
    });
  });
}
