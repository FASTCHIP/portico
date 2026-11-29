import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Socket } from "node:net";
export const challenge = () => randomBytes(32).toString("hex");
export const hex = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
export const proof = (key: string, role: "client" | "server", a: string, b: string) =>
  createHmac("sha256", Buffer.from(key, "hex")).update(`portico-v1|${role}|${a}|${b}`).digest("hex");
export const eq = (a: unknown, b: string) =>
  hex(a) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
export const send = (s: Socket, v: unknown) => {
  if (!s.destroyed && s.writableLength < 32768) s.write(JSON.stringify(v) + "\n");
  else s.destroy();
};
export function receive(s: Socket, fn: (msg: any) => void) {
  let buf = "";
  s.setEncoding("utf8");
  s.on("data", (b: string) => {
    if (b.length + buf.length > 16384) {
      s.destroy();
      return;
    }
    buf += b;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const v = JSON.parse(l);
        if (!v || Object.getPrototypeOf(v) !== Object.prototype) throw Error();
        fn(v);
      } catch {
        s.destroy();
        return;
      }
      if (s.destroyed) return;
    }
  });
}
