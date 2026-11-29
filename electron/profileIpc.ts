import { app, dialog, type BrowserWindow } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { Profiles } from "./profiles";
import { handle, on } from "./security/ipcGuard";
import { requireString } from "./security/validate";
import {mobaBookmarks} from './mobaBookmarks';
import { scanPuTTY } from "./putty";
import * as ssh from "./ssh";
import * as telnet from "./telnet";
export function registerProfiles(
  window: () => BrowserWindow | null,
  localWrite: (id: string, data: string) => void,
) {
  const profiles = new Profiles(path.join(app.getPath("userData"), "profiles-v1.json"));
  const owner = () => {
    const w = window();
    if (!w || w.isDestroyed()) throw Error("Window closed");
    return w;
  };
  handle("profiles:init", (_e, v) => profiles.run(() => profiles.init(v)));
  handle("profiles:list", () => profiles.run(() => profiles.snapshot()));
  handle('accounts:edit',(_e,id,n,u,p)=>profiles.run(()=>profiles.editAccount(id,n,u,p)));
  handle('accounts:promote',(_e,id,n)=>profiles.run(()=>profiles.promoteAccount(id,n)));
  handle('accounts:list',()=>profiles.run(()=>profiles.accountList()));
  handle('accounts:create',(_e,n,u,p)=>profiles.run(()=>profiles.newAccount(n,u,p)));
  handle('accounts:remove',(_e,id)=>profiles.run(()=>profiles.removeAccount(id)));
  handle("profiles:save", (_e,v)=>profiles.run(async()=>{
    if(v?.accountPick){const account=profiles.accountList().find(a=>a.id===v.accountPick);if(!account||!['ssh','rdp'].includes(v.protocol))throw Error('Недоступная учётная запись');const q=await dialog.showMessageBox(owner(),{type:'question',buttons:['Отмена','Использовать'],defaultId:0,cancelId:0,message:'Использовать сохранённую учётную запись?',detail:JSON.stringify(account.name)+' → '+JSON.stringify([account.username,v.cfg?.host,v.cfg?.port,v.cfg?.jump?.host??null])});if(q.response!==1)throw Error('Выбор учётной записи отменён');}return profiles.save(v)}));
  handle("profiles:tree", (_e, op, a, b) => profiles.run(() => profiles.tree(op, a, b)));
  handle("macro:save", (_e, name, data) => profiles.run(() => profiles.saveMacro(name, data)));
  handle("macro:delete", (_e, id) => profiles.run(() => profiles.removeMacro(id)));
  handle("macro:play", async (_e, id, pane) => {
    const target = requireString(pane, "pane", 160);
    const data = await profiles.run(() => profiles.forPlayback(id));
    if (ssh.isSshConnected(target)) ssh.sshWrite(target, data);
    else if (telnet.isTelnetConnected(target)) telnet.telnetWrite(target, data);
    else localWrite(target, data);
  });
  let preview: { token: string; rows: any[]; folders: string[]; expires: number } | undefined;
  let generation = 0;
  const clear = () => {
    preview = undefined;
    ++generation;
  };
  on("profiles:discardPreview", clear);
  handle("profiles:preview", async (_e, source) => {
    clear();
    const gen = generation;
    let rows: any[],
      folders: string[] = [];
    let skipped=0;
    if (source === "putty")
      rows = scanPuTTY().map((s) => ({
        id: randomUUID(),
        name: s.name,
        protocol: "ssh",
        folder: s.folder,
        cfg: s,
      }));
    else if(source==='moba'){
      const r=await dialog.showOpenDialog(owner(),{title:'MobaXterm — .ini / .mxtsessions',properties:['openFile'],filters:[{name:'MobaXterm',extensions:['ini','mxtsessions']}]});
      if(r.canceled||!r.filePaths[0])return {canceled:true};const fh=await fs.open(r.filePaths[0],'r');try{const st=await fh.stat();if(!st.isFile()||st.size>16*1024*1024)throw Error('Файл больше 16 МБ или не является обычным файлом');({rows,folders,skipped}=mobaBookmarks(await fh.readFile()));}finally{await fh.close()}
    } else if (source === "json") {
      const r = await dialog.showOpenDialog(owner(), {
        title: "Import Portico sessions",
        properties: ["openFile"],
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (r.canceled || !r.filePaths[0]) return { canceled: true };
      const fh = await fs.open(r.filePaths[0], "r");
      let v;
      try {
        const st = await fh.stat();
        if (!st.isFile() || st.size > 16 * 1024 * 1024) throw Error("Invalid or oversized import");
        v = JSON.parse(await fh.readFile("utf8"));
      } finally {
        await fh.close();
      }
      if (Array.isArray(v)) rows = v;
      else if (v?.format === "portico-sessions-v1" && Array.isArray(v.folders) && Array.isArray(v.sessions)) {
        rows = v.sessions;
        folders = v.folders;
      } else throw Error("Unrecognized Portico JSON");
    } else throw Error("Unknown import format");
    const sessions = profiles.previewImport(rows);
    if (gen !== generation) return { canceled: true };
    preview = { token: randomUUID(), rows, folders, expires: Date.now() + 300000 };
    const token = preview.token;
    const timer = setTimeout(() => {
      if (preview?.token === token) clear();
    }, 300000);
    timer.unref();
    return { token, sessions, skipped, folderCount: folders.length };
  });
  handle("profiles:import", (_e, token, selected) => {
    const p = preview;
    if (!p || p.token !== token || p.expires < Date.now()) throw Error("Import preview expired");
    if (
      !Array.isArray(selected) ||
      selected.length > p.rows.length ||
      !selected.every((i) => Number.isInteger(i) && i >= 0 && i < p.rows.length)
    )
      throw Error("Invalid selection");
    clear();
    return profiles.run(() =>
      profiles.importRows(
        [...new Set<number>(selected)].map((i) => p.rows[i]),
        p.folders,
      ),
    );
  });
  handle("profiles:export", async (_e, requested) => {
    const secrets = requested === true;
    const w = owner();
    const r = await dialog.showSaveDialog(w, {
      defaultPath: "sessions.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (r.canceled || !r.filePath) return { canceled: true };
    if (secrets) {
      const choice = await dialog.showMessageBox(w, {
        type: "warning",
        title: "Export readable credentials",
        message: "Write passwords and key passphrases in plaintext?",
        detail: r.filePath,
        buttons: ["Cancel", "Export passwords"],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice.response !== 1) return { canceled: true };
    }
    const data = await profiles.run(() => profiles.exportData(secrets));
    const temp = path.join(path.dirname(r.filePath), ".portico-" + randomUUID() + ".tmp");
    try {
      await fs.writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600, flag: "wx" });
      await fs.rename(temp, r.filePath);
    } finally {
      await fs.rm(temp, { force: true });
    }
    return { ok: true, path: r.filePath };
  });
  return profiles;
}
export function registerChallenges(window: () => BrowserWindow | null) {
  let pending: { id: string; count: number; finish: (v: string[] | null) => void } | undefined;
  ssh.setChallengePolicy(
    (c, signal) =>
      new Promise((resolve) => {
        const w = window();
        if (!w || pending || signal.aborted) return resolve(null);
        const id = randomUUID();
        const finish = (answers: string[] | null) => {
          if (pending?.id !== id) return;
          pending = undefined;
          signal.removeEventListener("abort", cancel);
          clearTimeout(timer);
          w.removeListener("closed", cancel);
          if (!w.isDestroyed()) w.webContents.send("auth:prompt", null);
          resolve(answers);
        };
        const cancel = () => finish(null);
        const timer = setTimeout(cancel, 60000);
        pending = { id, count: c.prompts.length, finish };
        signal.addEventListener("abort", cancel, { once: true });
        w.once("closed", cancel);
        w.webContents.send("auth:prompt", { id, ...c });
      }),
  );
  on("auth:answer", (_e, id, a) => {
    if (pending?.id === id && pending)
      pending.finish(
        Array.isArray(a) &&
          a.length === pending.count &&
          a.every((v) => typeof v === "string" && v.length <= 4096)
          ? a
          : null,
      );
  });
}
