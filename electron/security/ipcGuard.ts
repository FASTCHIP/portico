import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron";

/**
 * Every privileged IPC channel must come from the single application window's
 * main frame. A string id, a tab or any other renderer is not an authorization.
 */
let trusted: WebContents | null = null;

export class UntrustedSenderError extends Error {
  constructor() {
    super("Untrusted IPC sender");
    this.name = "UntrustedSenderError";
  }
}

let documentUrl = "";
export function setTrustedWebContents(wc: WebContents | null, exactUrl = ""): void {
  trusted = wc;
  documentUrl = exactUrl;
}
export function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  if (!trusted || trusted.isDestroyed() || event.sender !== trusted) return false;
  const frame = event.senderFrame;
  return !!frame && frame === trusted.mainFrame && !!documentUrl && frame.url === documentUrl;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** ipcMain.handle with an origin check; throws back to the caller on violation. */
export function handle(channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedSender(event)) throw new UntrustedSenderError();
    return fn(event, ...args);
  });
}

/** ipcMain.on with an origin check; fire-and-forget channels must not crash main. */
export function on(channel: string, fn: (event: IpcMainEvent, ...args: any[]) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedSender(event)) return;
    try {
      fn(event, ...args);
    } catch (e) {
      console.error("IPC_HANDLER_ERROR", channel, String(e));
    }
  });
}
