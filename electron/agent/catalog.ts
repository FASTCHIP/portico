// This allowlist is the entire external action language. Never turn a supplied string into a command.
export const actions = [
  "system.kernel",
  "system.uptime",
  "system.disk",
  "sudo.uid",
  "sudo.sshd_config_check",
] as const;
export type Action = (typeof actions)[number];
export type SudoMode = "off" | "noninteractive" | "login" | "separate" | "task-login";
export const elevated = (a: Action) => a === "sudo.uid" || a === "sudo.sshd_config_check";
export const commands: Record<Action, string> = {
  "system.kernel": "/usr/bin/uname -s",
  "system.uptime": "/usr/bin/cat /proc/uptime",
  "system.disk": "LC_ALL=C /usr/bin/df --output=pcent /",
  "sudo.uid": "/usr/bin/sudo -n -N -- /usr/bin/id -u",
  "sudo.sshd_config_check": "/usr/bin/sudo -n -N -- /usr/sbin/sshd -t",
};
export const UUID = "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$";
const id = { type: "string", pattern: UUID };
const obj = (properties: Record<string, any>) => ({
  type: "object" as const,
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
export const tools = [
  {
    name: "sessions_list",
    description: "List only the aliases explicitly shared by the desktop owner.",
    inputSchema: obj({}),
  },
  {
    name: "connection_open",
    description: "Open the selected saved SSH profile. No credentials or terminal are returned.",
    inputSchema: obj({ sessionId: id }),
  },
  {
    name: "connection_close",
    description: "Close your own SSH connection.",
    inputSchema: obj({ connectionId: id }),
  },
  {
    name: "action_run",
    description: "Run one fixed Linux diagnostic. sudo actions require separate approval in Portico.",
    inputSchema: obj({ connectionId: id, action: { type: "string", enum: [...actions] } }),
  },
  {name:'task_run',description:'Submit one exact privileged task for human approval. argv arrays, no stdin or returned remote text.',inputSchema:obj({connectionId:id,commands:{type:'array',minItems:1,maxItems:4,items:{type:'array',minItems:1,maxItems:12,items:{type:'string',minLength:1,maxLength:180}}}})},
];
export function valid(name: unknown, v: unknown): boolean {
  const tool = tools.find((t) => t.name === name);
  if (!tool || !v || Object.getPrototypeOf(v) !== Object.prototype) return false;
  const a = v as Record<string, unknown>,
    keys = Object.keys(a);
  if(name==='task_run')return keys.length===2&&Object.hasOwn(a,'connectionId')&&Object.hasOwn(a,'commands')&&typeof a.connectionId==='string'&&new RegExp(UUID).test(a.connectionId)&&Array.isArray(a.commands)&&a.commands.length>0&&a.commands.length<=4&&JSON.stringify(a.commands).length<=480&&a.commands.every(v=>Array.isArray(v)&&v.length>0&&v.length<=12&&v.every(s=>typeof s==='string'&&/^[\x20-\x7e]{1,180}$/.test(s)));
  return (
    keys.length === tool.inputSchema.required.length &&
    tool.inputSchema.required.every(
      (k) =>
        Object.hasOwn(a, k) &&
        typeof a[k] === "string" &&
        (k === "action" ? actions.includes(a[k] as Action) : new RegExp(UUID).test(a[k] as string)),
    )
  );
}
export function project(a: Action, s: string): Record<string, number | string | boolean> {
  if (a === "system.kernel" && /^Linux\r?\n?$/.test(s) && s.trim() === "Linux") return { kernel: "Linux" };
  if (a === "system.uptime" && /^\d{1,12}(?:\.\d{1,3})? \d{1,16}(?:\.\d{1,3})?\r?\n?$/.test(s))
    return { uptimeSeconds: Math.floor(Number(s.split(" ")[0])) };
  const d = a === "system.disk" && /^\s*Use%\s+(\d{1,3})%\s*$/.exec(s);
  if (d && Number(d[1]) <= 100) return { rootFilesystemUsedPercent: Number(d[1]) };
  if (a === "sudo.uid" && /^0\r?\n?$/.test(s) && s.trim() === "0") return { elevated: true };
  if (a === "sudo.sshd_config_check" && s === "") return { configurationValid: true };
  throw Error("invalid_result");
}
export class Fault extends Error {}
export const fail = (c: string): never => {
  throw new Fault(c);
};
