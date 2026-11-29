import type { PorticoApi } from "../electron/preload";

declare global {
  interface Window {
    portico: PorticoApi;
  }
}
export {};