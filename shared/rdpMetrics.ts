// Data only: renderer may ask by tab ID, never for an arbitrary WSMan target or credentials.
export type MetricCode =
  | "ended"
  | "not-ready"
  | "platform"
  | "busy"
  | "cooldown"
  | "declined"
  | "loopback"
  | "dns-name"
  | "access"
  | "kerberos"
  | "transport"
  | "timeout"
  | "session"
  | "query"
  | "dns"
  | "collector"
  | "script-policy";
export interface HostSample {
  host: string;
  cpu: number | null;
  ramTotal: number | null;
  ramUsed: number | null;
  volumes: {
    name: string;
    free: number | null;
    size: number | null;
    read: number | null;
    write: number | null;
    latencyMs: number | null;
  }[];
  gpu: { name: string; load: number | null; used: number | null }[];
}
export type MetricsResult =
  | { ok: true; sample: HostSample }
  | { ok: false; code: MetricCode; retryAfterMs?: number };
export interface NetSample {
  rx: number | null;
  tx: number | null;
  rtt: number | null;
  bw: number | null;
  fps: number | null;
}
