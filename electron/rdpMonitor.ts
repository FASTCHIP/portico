import { isIP } from "node:net";
import type { MetricsResult, MetricCode } from "../shared/rdpMetrics";
export function newMonitor(host: string) {
  return { host, allowed: false, busy: false, last: null as number | null };
}
interface Context {
  platform: string;
  ready: boolean;
  current: () => boolean;
  now: () => number;
  approve: (host: string) => Promise<boolean>;
  read: (host: string) => Promise<MetricsResult>;
}
export function metricsTargetIssue(host: string): MetricCode | undefined {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "." ||
    /^127\./.test(h) ||
    h === "[::1]" ||
    h === "::1"
  )
    return "loopback";
  // The fixed collector uses domain Kerberos, not NTLM, TrustedHosts, reverse DNS or an alternate host supplied by the renderer.
  if (
    !h ||
    h.length > 253 ||
    isIP(h) ||
    h.includes(":") ||
    /^[\d.]+$/.test(h) ||
    !h
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return "dns-name";
}
export async function pollWindows(
  m: ReturnType<typeof newMonitor>,
  c: Context,
): Promise<MetricsResult> {
  if (!c.current()) return { ok: false, code: "ended" };
  if (!c.ready) return { ok: false, code: "not-ready" };
  if (c.platform !== "win32") return { ok: false, code: "platform" };
  const issue = metricsTargetIssue(m.host);
  if (issue) return { ok: false, code: issue };
  if (m.busy) return { ok: false, code: "busy" };
  const remaining = m.last === null ? 0 : 3000 - (c.now() - m.last);
  if (remaining > 0)
    return { ok: false, code: "cooldown", retryAfterMs: Math.ceil(remaining) };
  m.busy = true;
  try {
    if (!m.allowed) {
      const yes = await c.approve(m.host);
      if (!c.current()) return { ok: false, code: "ended" };
      if (!yes) return { ok: false, code: "declined" };
      m.allowed = true;
    }
    if (!c.current()) return { ok: false, code: "ended" };
    m.last = c.now();
    const result = await c.read(m.host);
    return c.current() ? result : { ok: false, code: "ended" };
  } catch {
    return { ok: false, code: c.current() ? "collector" : "ended" };
  } finally {
    m.busy = false;
  }
}
