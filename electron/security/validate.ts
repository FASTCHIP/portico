import * as path from "path";

/** Small, dependency-free validators shared by IPC handlers. */

export function requireString(value: unknown, field: string, max = 4096): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  if (value.length > max) throw new Error(`${field} is too long`);
  return value;
}

export function requirePort(value: unknown, field = "port"): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`${field} must be an integer between 1 and 65535`);
  }
  return n;
}

/** Hostnames, IPv4 and bracketed IPv6; no whitespace, CR/LF, quotes or separators. */
export function requireHost(value: unknown, field = "host"): string {
  const host = requireString(value, field, 255).trim();
  if (!host) throw new Error(`${field} is required`);
  if (!/^[A-Za-z0-9._:[\]-]+$/.test(host)) throw new Error(`${field} contains unsupported characters`);
  return host;
}

/** Username or domain\user; no control characters (blocks .rdp/argv injection). */
export function requireUserName(value: unknown, field = "username"): string {
  const user = requireString(value ?? "", field, 256);
  if (/[\u0000-\u001f\u007f]/.test(user)) throw new Error(`${field} contains control characters`);
  return user;
}

/** One path segment as reported by a remote server. */
export function requireFileName(value: unknown): string {
  const name = requireString(value, "file name", 255);
  if (!name || name === "." || name === "..") throw new Error("Invalid file name");
  if (/[/\\\u0000-\u001f\u007f]/.test(name)) throw new Error("File name contains a path separator or control character");
  return name;
}

/** Resolve `candidate` and require it to stay inside `root`. */
export function resolveInside(root: string, candidate: string): string | null {
  const realRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  const rel = path.relative(realRoot, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return resolved;
}

/** Reject `..` traversal and raw separators in a remote path (server-provided). */
export function isSafeRemoteSegment(segment: string): boolean {
  return !!segment && segment !== "." && segment !== ".." && !/[/\\\u0000-\u001f\u007f]/.test(segment);
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}