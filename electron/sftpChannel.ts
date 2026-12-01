import type { SFTPWrapper } from "ssh2";

// ssh2 may drop requests issued *after* channel closure without invoking their callbacks.
// Record lifecycle at channel acquisition. Do not send cleanup RPCs to an already dead channel.
const status = new WeakMap<SFTPWrapper, { closed: boolean }>();
export function watchChannel(s: SFTPWrapper, invalidate: () => void) {
  const state = { closed: false };
  status.set(s, state);
  const close = () => {
    if (!state.closed) {
      state.closed = true;
      invalidate();
    }
  };
  s.once("end", close);
  s.once("close", close);
  s.on("error", close);
}
export const channelOpen = (s: SFTPWrapper) =>
  status.get(s)?.closed !== true && (s as SFTPWrapper & { readable?: boolean }).readable !== false;
