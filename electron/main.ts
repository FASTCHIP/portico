import { app, BrowserWindow, shell, dialog, powerMonitor } from "electron";
import { pathToFileURL } from "node:url";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { spawn } from "child_process";
import * as pty from "node-pty";
import * as sshEngine from "./ssh";
import { SshMetricWatch } from "./sshMetrics";
import * as telnetEngine from "./telnet";
import * as tunnelEngine from "./tunnels";
import { handle, on, setTrustedWebContents } from "./security/ipcGuard";
import {
  requireHost,
  requirePort,
  requireString,
  requireUserName,
  requireFileName,
  clampInt,
} from "./security/validate";
import {registerRdp,stopRdp} from './rdp';
import {registerEdit} from './sftpEdit';
import { registerProfiles, registerChallenges } from "./profileIpc";
import { registerAgents } from "./agent/gateway";
let revokeAgent = () => {};

declare const __PORTICO_DEV__: boolean;
const isDev = typeof __PORTICO_DEV__ !== "undefined" && __PORTICO_DEV__ && !app.isPackaged;
if (isDev) {
  const devProfile = path.join(app.getPath("appData"), "Portico-development");
  app.setPath("userData", devProfile);
  app.setPath("sessionData", devProfile);
}
let win: BrowserWindow | null = null;
function sendToWindow(channel:string,...args:unknown[]) {
  const w=win;
  if(!w || w.isDestroyed()) return;
  const contents=w.webContents;
  if(contents.isDestroyed() || contents.isCrashed()) return;
  contents.send(channel,...args);
}

const sshMetrics = new SshMetricWatch(sshEngine.getSshClient,sshEngine.getSftp,(id,token,event)=>sendToWindow('ssh:metric-event',id,token,event));
const metricKey=(v:unknown,max:number)=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[a-zA-Z0-9_-]+$/.test(v);

// ---- PTY registry ----
const ptys = new Map<string, pty.IPty>();
const pendingSSH = new Map<string, symbol>(),
  pendingTelnet = new Map<string, symbol>();

function defaultShell(): string {
  if (process.platform === "win32") {
    return "powershell.exe";
  }
  return process.env.SHELL || "/bin/bash";
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 640,
    minHeight: 480,
    title: "Portico",
    backgroundColor: "#f0f0f0",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      disableDialogs: false,
    },
  });
  win.setMenuBarVisibility(false);
  const documentUrl = isDev
    ? "http://127.0.0.1:5199/"
    : pathToFileURL(path.resolve(__dirname, "../dist/index.html")).href;
  setTrustedWebContents(win.webContents, documentUrl);
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (["https:", "http:"].includes(u.protocol)) void shell.openExternal(u.href).catch(() => {});
    } catch {
      /* invalid */
    }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-frame-navigate", (e) => e.preventDefault());
  win.webContents.on("will-redirect", (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, respond) => respond(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  void win.loadURL(documentUrl);
  sshEngine.setHostKeyPolicy((info) => {
    if (!win) return false;
    const choice = dialog.showMessageBoxSync(win, {
      type: "question",
      buttons: ["Trust this host", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      title: "Unknown SSH host key",
      message: `First connection to ${info.host}:${info.port}`,
      detail: `Fingerprint:\n${info.fingerprint}\n\nVerify it against the server administrator before trusting this host.`,
    });
    return choice === 0;
  });
  const teardown = () => {
    sshMetrics.stop();
    stopRdp();
    revokeAgent();
    for (const p of ptys.values()) {
      try {
        p.kill();
      } catch {}
    }
    ptys.clear();
    tunnelEngine.stopAllTunnels();
    sshEngine.sshDisconnectAll();
    telnetEngine.telnetDisconnectAll();
    pendingSSH.clear();
    pendingTelnet.clear();
  };
  win.webContents.on("render-process-gone", teardown);
  win.webContents.on("did-start-navigation", (_e, _url, _inPlace, mainFrame) => {
    if (mainFrame) {sshMetrics.stop();revokeAgent();}
  });
  win.on("closed", () => {
    win = null;
    setTrustedWebContents(null);
    teardown();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(() => {
    const profiles = registerProfiles(
      () => win,
      (id, data) => {
        const p = ptys.get(id);
        if (!p) throw Error("Pane is not connected");
        p.write(data);
      },
    );
    handle('about:info',()=>{const meta=JSON.parse(fs.readFileSync(path.join(__dirname,'../package.json'),'utf8'));const d=path.join(__dirname,'../dist');return {author:meta.author,version:meta.version+'-'+meta.buildRelease,license:fs.readFileSync(path.join(d,'PORTICO-LICENSE.txt'),'utf8'),items:JSON.parse(fs.readFileSync(path.join(d,'third-party.json'),'utf8'))}});
    handle('about:chromium',()=>shell.openPath(path.join(path.dirname(process.execPath),'LICENSES.chromium.html')));
    let editorOwnedFullscreen:BrowserWindow|null=null;
    handle('editor:fullscreen',(_e,on)=>{const w=win;if(!w||w.isDestroyed()||typeof on!=='boolean')return false;if(on&&!w.isFullScreen()){editorOwnedFullscreen=w;w.setFullScreen(true)}else if(!on&&editorOwnedFullscreen===w){editorOwnedFullscreen=null;w.setFullScreen(false)}return true});
    registerEdit(()=>win);
    registerChallenges(() => win);
    revokeAgent = registerAgents(profiles, () => win);
    powerMonitor.on("lock-screen", revokeAgent);
    powerMonitor.on("suspend", revokeAgent);
    app.on("before-quit", revokeAgent);
    handle("pty:start", (_e, id: string, cols: number, rows: number) => {
      if (ptys.has(id)) return { pid: ptys.get(id)!.pid };
      const shellExe = defaultShell();
      const args = process.platform === "win32" && /powershell|pwsh/i.test(shellExe) ? ["-NoLogo"] : [];
      const p = pty.spawn(shellExe, args, {
        name: "xterm-256color",
        cols: clampInt(cols, 1, 1000, 80),
        rows: clampInt(rows, 1, 1000, 24),
        cwd: os.homedir(),
        env: { ...process.env, TERM: "xterm-256color" } as Record<string, string>,
      });
      ptys.set(id, p);
      p.onData((data) => sendToWindow("pty:data", id, data));
      p.onExit(({ exitCode }) => {
        ptys.delete(id);
        sendToWindow("pty:exit", id, exitCode);
      });
      return { pid: p.pid };
    });
    on("pty:write", (_e, id: string, data: string) => ptys.get(id)?.write(data));
    on("pty:resize", (_e, id: string, cols: number, rows: number) => {
      try {
        ptys.get(id)?.resize(cols, rows);
      } catch {
        /* race on exit */
      }
    });
    on("pty:kill", (_e, id: string) => {
      try {
        ptys.get(id)?.kill();
      } catch {
        /* already dead */
      }
      ptys.delete(id);
    });
    handle("app:saveText", async (_e, text: string, defaultName: string) => {
      const r = await dialog.showSaveDialog(win!, {
        defaultPath: defaultName,
        filters: [{ name: "Text", extensions: ["txt", "log"] }],
      });
      if (r.canceled || !r.filePath) return { ok: false };
      fs.writeFileSync(r.filePath, text, "utf8");
      return { ok: true, path: r.filePath };
    });
    handle("app:info", () => ({
      platform: process.platform,
      homedir: os.homedir(),
      shell: defaultShell(),
      version: app.getVersion(),
    }));

    // ---- SSH engine ----
    sshEngine.setSender(sendToWindow);
    sshEngine.onSessionClosed(id=>sshMetrics.stop(id));
    on('ssh:metric-watch',(_e,id,token)=>{if(metricKey(id,160)&&metricKey(token,64))sshMetrics.start(id,token)});
    on('ssh:metric-unwatch',(_e,id,token)=>{if(metricKey(id,160)&&metricKey(token,64))sshMetrics.stop(id,token)});
    handle("ssh:connect", async (_e, id: string, profileId: string) => {
      const key = requireString(id, "pane", 160);
      const attempt = Symbol();
      pendingSSH.set(key, attempt);
      try {
        const cfg = await profiles.run(() => profiles.forConnection(profileId, "ssh"));
        if (pendingSSH.get(key) !== attempt) throw Error("Connection cancelled");
        return await sshEngine.sshConnect(key, cfg);
      } catch (e) {
        return { ok: false, error: String((e as Error).message || e) };
      } finally {
        if (pendingSSH.get(key) === attempt) pendingSSH.delete(key);
      }
    });
    on("ssh:write", (_e, id: string, data: string) => sshEngine.sshWrite(id, data));
    on("ssh:resize", (_e, id: string, cols: number, rows: number) => sshEngine.sshResize(id, cols, rows));
    on("ssh:disconnect", (_e, id: string) => {
      pendingSSH.delete(id);
      sshEngine.sshDisconnect(id);
    });

    // ---- Telnet ----
    telnetEngine.setSender(sendToWindow);
    handle("telnet:connect", async (_e, id: string, profileId: string) => {
      const key = requireString(id, "pane", 160),
        attempt = Symbol();
      pendingTelnet.set(key, attempt);
      try {
        const cfg = await profiles.run(() => profiles.forConnection(profileId, "telnet"));
        if (pendingTelnet.get(key) !== attempt) throw Error("Connection cancelled");
        return await telnetEngine.telnetConnect(key, cfg);
      } catch (e) {
        return { ok: false, error: String(e) };
      } finally {
        if (pendingTelnet.get(key) === attempt) pendingTelnet.delete(key);
      }
    });
    on("telnet:write", (_e, id: string, data: string) => telnetEngine.telnetWrite(id, data));
    on("telnet:resize", (_e, id: string, cols: number, rows: number) =>
      telnetEngine.telnetResize(id, cols, rows),
    );
    on("telnet:disconnect", (_e, id: string) => {
      pendingTelnet.delete(id);
      telnetEngine.telnetDisconnect(id);
    });

    registerRdp(profiles,()=>win);
    handle("sftp:list", async (_e, id: string, p: string) => {
      try {
        return await sshEngine.sftpList(id, p);
      } catch (e) {
        return { error: String((e as Error).message || e) };
      }
    });
    handle("sftp:download", async (_e, id: string, dir: string, filename: string) => {
      try {
        const name = requireFileName(filename),
          remote = path.posix.join(requireString(dir, "directory"), name);
        const client = sshEngine.getSshClient(id);
        if (!client) throw Error("Not connected");
        const r = await dialog.showOpenDialog(win!, {
          title: `Download ${name} — select a directory`,
          defaultPath: app.getPath("downloads"),
          properties: ["openDirectory", "createDirectory"],
        });
        if (r.canceled || !r.filePaths[0]) return { canceled: true };
        if (client !== sshEngine.getSshClient(id)) throw Error("Session changed");
        return await sshEngine.sftpDownload(id, remote, r.filePaths[0], name);
      } catch (e) {
        return { error: String((e as Error).message) };
      }
    });
    handle("sftp:upload", async (_e, id: string, dir: string, dropped?:string) => {
      try {
        const destination = requireString(dir, "remote directory");
        const client = sshEngine.getSshClient(id);
        if (!client) throw Error("Not connected");
        let local:string;if(dropped!==undefined){if(typeof dropped!=='string'||!path.isAbsolute(dropped))throw Error('Invalid file');const confirm=await dialog.showMessageBox(win!,{type:'question',message:'Отправить файл на сервер?',detail:JSON.stringify(dropped)+' → '+JSON.stringify(destination),buttons:['Отмена','Отправить'],defaultId:0,cancelId:0});if(confirm.response!==1)return {canceled:true};if(!(await fs.promises.lstat(dropped)).isFile())throw Error('Only regular files supported');local=dropped}else{const r = await dialog.showOpenDialog(win!, {
          title: "Upload file to " + destination,
          properties: ["openFile"],
        });
        if (r.canceled || !r.filePaths[0]) return { canceled: true };local=r.filePaths[0]}
        if (client !== sshEngine.getSshClient(id)) throw Error("Session changed");
        return await sshEngine.sftpUpload(id, local, destination, async (name) => {
          const a = await dialog.showMessageBox(win!, {
            type: "warning",
            message: `Replace ${name} on the server?`,
            detail: destination,
            buttons: ["Cancel", "Replace"],
            defaultId: 0,
            cancelId: 0,
          });
          return a.response === 1 && client === sshEngine.getSshClient(id);
        });
      } catch (e) {
        return { error: String((e as Error).message) };
      }
    });

    // ---- SSH tunnels ----
    tunnelEngine.setSender(sendToWindow);
    handle("tunnel:start", async (_e, cfg: tunnelEngine.TunnelCfg) => tunnelEngine.startTunnel(cfg));
    handle("tunnel:stop", (_e, id: string) => tunnelEngine.stopTunnel(id));
    handle("tunnel:list", () => tunnelEngine.listTunnels());

    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

app.on("window-all-closed", () => {
  for (const p of ptys.values()) {
    try {
      p.kill();
    } catch {
      /* noop */
    }
  }
  ptys.clear();
  tunnelEngine.stopAllTunnels();
  sshEngine.sshDisconnectAll();
  telnetEngine.telnetDisconnectAll();
  if (process.platform !== "darwin") app.quit();
});
