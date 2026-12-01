import { contextBridge, ipcRenderer, webUtils } from "electron";

const api = {
  agentAdmin: {
    state: () => ipcRenderer.invoke("agentAdmin:state"),
    share: (id: string, mode: string, pem: string, minutes: number) =>
      ipcRenderer.invoke("agentAdmin:share", id, mode, pem, minutes),
    revoke: () => ipcRenderer.invoke("agentAdmin:revoke"),
    separate: (id: string, value: string) => ipcRenderer.invoke("agentAdmin:separate", id, value),
  },
  accounts:{edit:(id:string,n:string,u:string,p:string)=>ipcRenderer.invoke('accounts:edit',id,n,u,p),promote:(id:string,n:string)=>ipcRenderer.invoke('accounts:promote',id,n),list:():Promise<{id:string;name:string;username:string}[]>=>ipcRenderer.invoke('accounts:list'),create:(name:string,user:string,pw:string)=>ipcRenderer.invoke('accounts:create',name,user,pw),remove:(id:string)=>ipcRenderer.invoke('accounts:remove',id)},
  profiles: {
    init: (legacy: { sessions: string | null; folders: string | null; macros: string | null }) =>
      ipcRenderer.invoke("profiles:init", legacy),
    list: () => ipcRenderer.invoke("profiles:list"),
    save: (draft: unknown) => ipcRenderer.invoke("profiles:save", draft),
    tree: (op: string, a: unknown, b?: unknown) => ipcRenderer.invoke("profiles:tree", op, a, b),
    preview: (source: "putty" | "json" | "moba") => ipcRenderer.invoke("profiles:preview", source),
    import: (token: string, indices: number[]) => ipcRenderer.invoke("profiles:import", token, indices),
    discardPreview: () => ipcRenderer.send("profiles:discardPreview"),
    export: (...args: []) => args.length
      ? Promise.reject(new Error("Экспорт секретов не поддерживается"))
      : ipcRenderer.invoke("profiles:export"),
    saveMacro: (name: string, data: string) => ipcRenderer.invoke("macro:save", name, data),
    deleteMacro: (id: string) => ipcRenderer.invoke("macro:delete", id),
    playMacro: (id: string, pane: string) => ipcRenderer.invoke("macro:play", id, pane),
  },
  auth: {
    onPrompt: (
      cb: (p: { id: string; peer: string; prompts: { prompt: string; echo: boolean }[] } | null) => void,
    ) => {
      const h = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p);
      ipcRenderer.on("auth:prompt", h);
      return () => {
        ipcRenderer.removeListener("auth:prompt", h);
      };
    },
    answer: (id: string, answers: string[] | null) => ipcRenderer.send("auth:answer", id, answers),
  },
  pty: {
    start: (id: string, cols: number, rows: number) => ipcRenderer.invoke("pty:start", id, cols, rows),
    write: (id: string, data: string) => ipcRenderer.send("pty:write", id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.send("pty:resize", id, cols, rows),
    kill: (id: string) => ipcRenderer.send("pty:kill", id),
    onData: (cb: (id: string, data: string) => void) => {
      const h = (_e: unknown, id: string, data: string) => cb(id, data);
      ipcRenderer.on("pty:data", h);
      return () => {
        ipcRenderer.removeListener("pty:data", h);
      };
    },
    onExit: (cb: (id: string, code: number) => void) => {
      const h = (_e: unknown, id: string, code: number) => cb(id, code);
      ipcRenderer.on("pty:exit", h);
      return () => {
        ipcRenderer.removeListener("pty:exit", h);
      };
    },
  },
  appInfo: () => ipcRenderer.invoke("app:info"),
  saveText: (text: string, defaultName: string) => ipcRenderer.invoke("app:saveText", text, defaultName),
  ssh: {
    watchMetrics:(id:string,token:string)=>ipcRenderer.send('ssh:metric-watch',id,token),
    unwatchMetrics:(id:string,token:string)=>ipcRenderer.send('ssh:metric-unwatch',id,token),
    onMetrics:(cb:(id:string,token:string,v:import('../shared/sshMetrics').SshMetricEvent)=>void)=>{const h=(_:unknown,id:string,token:string,v:import('../shared/sshMetrics').SshMetricEvent)=>cb(id,token,v);ipcRenderer.on('ssh:metric-event',h);return ()=>{ipcRenderer.removeListener('ssh:metric-event',h)}},
    connect: (id: string, profileId: string) => ipcRenderer.invoke("ssh:connect", id, profileId),
    write: (id: string, data: string) => ipcRenderer.send("ssh:write", id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.send("ssh:resize", id, cols, rows),
    disconnect: (id: string) => ipcRenderer.send("ssh:disconnect", id),
    onData: (cb: (id: string, data: string) => void) => {
      const h = (_e: unknown, id: string, data: string) => cb(id, data);
      ipcRenderer.on("ssh:data", h);
      return () => {
        ipcRenderer.removeListener("ssh:data", h);
      };
    },
    onExit: (cb: (id: string, code: number, msg?: string) => void) => {
      const h = (_e: unknown, id: string, code: number, msg?: string) => cb(id, code, msg);
      ipcRenderer.on("ssh:exit", h);
      return () => {
        ipcRenderer.removeListener("ssh:exit", h);
      };
    },
    onConnected: (cb: (id: string, target: string) => void) => {
      const h = (_e: unknown, id: string, target: string) => cb(id, target);
      ipcRenderer.on("ssh:connected", h);
      return () => {
        ipcRenderer.removeListener("ssh:connected", h);
      };
    },
  },
  rdp: {hostMetrics:(id:string,lang?:'ru'|'en'):Promise<import('../shared/rdpMetrics').MetricsResult>=>ipcRenderer.invoke('rdp:metrics',id,lang),
    start:(id:string,profile:string,pw:string,remember?:{scope:'session'}|{scope:'book';name:string},destination?:{host:string;port:number;username:string;card:boolean})=>ipcRenderer.invoke('rdp:start',id,profile,pw,remember,destination), stop:(id:string)=>ipcRenderer.invoke('rdp:stop',id),input:(id:string,t:number,a:number,b:number)=>ipcRenderer.invoke('rdp:input',id,t,a,b),listen:(cb:(id:string,t:string,data:any)=>void)=>{const h=(_:unknown,id:string,t:string,data:any)=>cb(id,t,data);ipcRenderer.on('rdp:event',h);return ()=>{ipcRenderer.removeListener('rdp:event',h)}},
  },
  telnet: {
    connect: (id: string, profileId: string) => ipcRenderer.invoke("telnet:connect", id, profileId),
    write: (id: string, data: string) => ipcRenderer.send("telnet:write", id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.send("telnet:resize", id, cols, rows),
    disconnect: (id: string) => ipcRenderer.send("telnet:disconnect", id),
    onData: (cb: (id: string, data: string) => void) => {
      const h = (_e: unknown, id: string, data: string) => cb(id, data);
      ipcRenderer.on("telnet:data", h);
      return () => {
        ipcRenderer.removeListener("telnet:data", h);
      };
    },
    onExit: (cb: (id: string, code: number, msg?: string) => void) => {
      const h = (_e: unknown, id: string, code: number, msg?: string) => cb(id, code, msg);
      ipcRenderer.on("telnet:exit", h);
      return () => {
        ipcRenderer.removeListener("telnet:exit", h);
      };
    },
    onConnected: (cb: (id: string, target: string) => void) => {
      const h = (_e: unknown, id: string, target: string) => cb(id, target);
      ipcRenderer.on("telnet:connected", h);
      return () => {
        ipcRenderer.removeListener("telnet:connected", h);
      };
    },
  },
  about:{info:()=>ipcRenderer.invoke('about:info'),chromium:()=>ipcRenderer.invoke('about:chromium')},
  sftp: {
    dropFile:(id:string,dir:string,file:File)=>ipcRenderer.invoke('sftp:upload',id,dir,webUtils.getPathForFile(file)),
    editorFullscreen:(on:boolean)=>ipcRenderer.invoke('editor:fullscreen',on),
    editOpen:(id:string,dir:string,name:string)=>ipcRenderer.invoke('edit:open',id,dir,name),editSave:(token:string,text:string)=>ipcRenderer.invoke('edit:save',token,text),editClose:(token:string)=>ipcRenderer.invoke('edit:close',token),remove:(id:string,dir:string,name:string)=>ipcRenderer.invoke('edit:delete',id,dir,name),
    list: (id: string, p: string) => ipcRenderer.invoke("sftp:list", id, p),
    download: (id: string, dir: string, name: string) => ipcRenderer.invoke("sftp:download", id, dir, name),
    upload: (id: string, dir: string) => ipcRenderer.invoke("sftp:upload", id, dir),
  },
  tunnel: {
    start: (cfg: unknown) => ipcRenderer.invoke("tunnel:start", cfg),
    stop: (id: string) => ipcRenderer.invoke("tunnel:stop", id),
    list: () => ipcRenderer.invoke("tunnel:list"),
    onUpdate: (cb: (list: unknown[]) => void) => {
      const h = (_e: unknown, list: unknown[]) => cb(list);
      ipcRenderer.on("tunnel:update", h);
      return () => {
        ipcRenderer.removeListener("tunnel:update", h);
      };
    },
  },
};

contextBridge.exposeInMainWorld("portico", api);
export type PorticoApi = typeof api;
