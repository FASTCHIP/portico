// Read-only import of saved sessions from the Windows PuTTY registry.
import { execSync } from "child_process";

export interface ImportedSession {
  name: string;
  host: string;
  port: number;
  username: string;
  password?: string;
  privateKeyPath?: string;
  folder?: string;
  jump?: { host: string; port: number; username: string };
  auth: "password" | "key" | "agent";
}

export function scanPuTTY(): ImportedSession[] {
  if (process.platform !== "win32") return [];
  let raw = "";
  try {
    raw = execSync('reg query "HKCU\\Software\\SimonTatham\\PuTTY\\Sessions" /s', { encoding: "utf8", timeout: 15000 });
  } catch { return []; }
  const out: ImportedSession[] = [];
  let cur: Record<string, string> | null = null;
  let curName = "";
  const flush = () => {
    if (!cur || !cur.HostName) return;
    const port = parseInt(cur.PortNumber ?? "22", 10) || 22;
    const proto = (cur.Protocol ?? "ssh").toLowerCase();
    if (proto !== "ssh") return;
    const keyFile = cur.PublicKeyFile ?? "";
    out.push({
      name: decodeURIComponent(curName),
      host: cur.HostName,
      port,
      username: cur.UserName ?? "",
      privateKeyPath: keyFile || undefined,
      auth: keyFile ? "key" : "agent",
    });
  };
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("HKEY_")) {
      flush();
      curName = line.split("\\").pop() ?? "";
      cur = {};
      continue;
    }
    const m = line.match(/^\s+(\S+)\s+REG_(?:SZ|EXPAND_SZ|DWORD)\s+(.*)$/);
    if (m && cur) {
      let val = m[2].trim();
      if (val.startsWith("0x")) val = String(parseInt(val, 16));
      cur[m[1]] = val;
    }
  }
  flush();
  return out;
}