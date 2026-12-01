// Data only. Neither the human UI nor an agent can select a file, executable or target through this interface.
export interface SshHostInfo {
  os: string | null;
  model: string | null;
  cpus: number | null;
}
export interface SshMemory {
  total: number;
  used: number | null;
}
export interface SshDisk {
  total: number;
  used: number;
  available: number;
  pct: number;
}
export interface SshSample {
  cpu: number | null;
  memory: SshMemory | null;
  disk: SshDisk | null;
  uptime: number | null;
  load: number | null;
  info: SshHostInfo;
}
export type SshMetricEvent =
  | { state: "live"; sample: SshSample }
  | { state: "opening" | "unavailable" | "sftp" | "timeout" | "ended" };
