import type { SshDisk, SshHostInfo, SshMemory } from "../shared/sshMetrics";
const integer = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const intText = (v: string) =>
  /^\d{1,16}$/.test(v) && integer(Number(v)) ? Number(v) : null;
export function cpuTicks(s: string): number[] | null {
  const m = /^cpu[ \t]+([^\r\n]+)(?:\r?\n|$)/.exec(s);
  if (!m) return null;
  const v = m[1].trim().split(/\s+/).slice(0, 8).map(intText);
  if (v.length < 4 || v.some((x) => x === null)) return null;
  return (v as number[]).concat(Array(8 - v.length).fill(0)); // guest and guest_nice are already included in user/nice
}
export function cpuUsage(a: number[] | null, b: number[] | null) {
  if (!a || !b) return null;
  const d = b.map((x, i) => x - a[i]);
  if (d.some((v) => v < 0)) return null;
  const total = d.reduce((x, y) => x + y, 0);
  if (!integer(total) || !total) return null;
  return Math.round(((total - d[3] - d[4]) * 100) / total);
}
export function memory(s: string): SshMemory | null {
  function kb(key: string) {
    const m = new RegExp(
      "^" + key + ":[ \\t]*(\\d{1,16})[ \\t]+kB[ \\t]*\\r?$",
      "m",
    ).exec(s);
    if (!m) return null;
    const n = Number(m[1]) * 1024;
    return integer(n) ? n : null;
  }
  const total = kb("MemTotal"),
    avail = kb("MemAvailable");
  if (!total) return null;
  return {
    total,
    used: avail !== null && avail <= total ? total - avail : null,
  };
}
export function rootDisk(raw: unknown): SshDisk | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const n = (k: string) => {
    const v = o[k];
    return typeof v === "bigint" &&
      v >= 0n &&
      v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : integer(v)
        ? Number(v)
        : NaN;
  };
  const blocks = n("f_blocks"),
    free = n("f_bfree"),
    avail = n("f_bavail"),
    size = n("f_frsize");
  if (
    ![blocks, free, avail, size].every(Number.isSafeInteger) ||
    blocks <= 0 ||
    size <= 0 ||
    free > blocks ||
    avail > free ||
    !integer(blocks * size)
  )
    return null;
  const used = blocks - free,
    usable = used + avail;
  return usable
    ? {
        total: blocks * size,
        used: used * size,
        available: avail * size,
        pct: Math.ceil((100 * used) / usable),
      }
    : null;
}
function decimal(s: string) {
  const v = s.trim().split(/\s+/, 1)[0];
  if (!/^\d{1,14}(?:\.\d{1,6})?$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export const loadOne = decimal;
export function uptime(s: string) {
  const v = decimal(s);
  return v === null ? null : Math.floor(v);
}
function online(raw: string) {
  const ranges = raw.trim().split(",");
  if (!ranges[0] || ranges.length > 256) return null;
  let prev = -1,
    n = 0;
  for (const r of ranges) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(r);
    if (!m) return null;
    const from = Number(m[1]),
      to = Number(m[2] ?? m[1]);
    if (from <= prev || to < from || to > 262143) return null;
    n += to - from + 1;
    prev = to;
  }
  return n || null;
}
const label = (s: string | undefined) =>
  s
    ?.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim()
    .slice(0, 96) || null;
export function describe(
  os: string,
  cpu: string,
  cpuList: string,
): SshHostInfo {
  let name = /^PRETTY_NAME=(.*)$/m.exec(os)?.[1]?.trim() || "";
  if (
    (name.startsWith('"') && name.endsWith('"')) ||
    (name.startsWith("'") && name.endsWith("'"))
  )
    name = name.slice(1, -1); // literal text only; never source os-release
  const c =
    /^model name\s*:\s*(.+)$/im.exec(cpu) ||
    /^Hardware\s*:\s*(.+)$/im.exec(cpu);
  return { os: label(name), model: label(c?.[1]), cpus: online(cpuList) };
}
