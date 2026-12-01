import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { MetricsResult, MetricCode } from "../shared/rdpMetrics";
import { metricsTargetIssue } from "./rdpMonitor";
const exec = promisify(execFile);
const counter = (v: unknown, max = Infinity) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
const label = (v: unknown) =>
  typeof v === "string"
    ? v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, 160)
    : "";
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function decodeCollector(stdout: string): MetricsResult {
  try {
    const v: unknown = JSON.parse(stdout.trim());
    if (
      !obj(v) ||
      !label(v.host) ||
      !Array.isArray(v.volumes) ||
      !Array.isArray(v.gpu) ||
      v.volumes.length > 256 ||
      v.gpu.length > 256
    )
      throw Error();
    return {
      ok: true,
      sample: {
        host: label(v.host),
        cpu: counter(v.cpu, 100),
        ramTotal: counter(v.ramTotal),
        ramUsed: counter(v.ramUsed),
        volumes: v.volumes
          .filter(obj)
          .map((x) => ({
            name: label(x.name),
            free: counter(x.free),
            size: counter(x.size),
            read: counter(x.read),
            write: counter(x.write),
            latencyMs: counter(x.latencyMs),
          })),
        gpu: v.gpu
          .filter(obj)
          .map((x) => ({
            name: label(x.name),
            load: counter(x.load, 100),
            used: counter(x.used),
          })),
      },
    };
  } catch {
    return { ok: false, code: "collector" };
  }
}
const outcomes: Record<number, MetricCode> = {
  21: "access",
  22: "kerberos",
  23: "transport",
  24: "timeout",
  25: "session",
  26: "query",
  27: "dns",
};
export function collectorFailure(error: unknown): MetricsResult {
  const e = obj(error) ? error : {};
  const code =
    (typeof e.code === "number" && outcomes[e.code]) ||
    (e.killed
      ? "timeout"
      : /PSSecurityException/.test(String(e.stderr || "").slice(0, 12000))
        ? "script-policy"
        : "collector");
  return { ok: false, code };
}
export async function readHostMetrics(host: string): Promise<MetricsResult> {
  if (process.platform !== "win32") return { ok: false, code: "platform" };
  const issue = metricsTargetIssue(host);
  if (issue) return { ok: false, code: issue };
  const exe = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  try {
    const { stdout } = await exec(
      exe,
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.join(__dirname, "../native/rdp/host-metrics.ps1"),
      ],
      {
        env: { ...process.env, PORTICO_METRICS_HOST: host },
        timeout: 24000,
        maxBuffer: 524288,
        windowsHide: true,
        encoding: "utf8",
      },
    );
    return decodeCollector(stdout);
  } catch (e) {
    return collectorFailure(e);
  }
}
