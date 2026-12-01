import { defineConfig } from "vite";
import {notices} from './scripts/notices';
import react from "@vitejs/plugin-react";

/**
 * Production-only CSP. In dev the React plugin injects an inline preamble and
 * HMR needs a websocket, so the strict policy is added at build time only.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join("; ");

const cspPlugin = {
  name: "portico-csp",
  apply: "build" as const,
  transformIndexHtml(html: string) {
    return html.replace(
      "</head>",
      `    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n  </head>`,
    );
  },
};

// Normalize the first-party HTML before Vite moves the module tag. On a CRLF checkout
// its removal otherwise leaves a stray CR. Keep CSP injection in the original build phase.
const canonicalHtml = {
  name: 'portico-canonical-html',
  apply: 'build' as const,
  transformIndexHtml: { order: 'pre' as const, handler: (html: string) => html.replace(/\r\n/g, '\n') },
};

export default defineConfig({
  plugins: [react(), canonicalHtml, cspPlugin, notices()],
  base: "./",
  server: { port: 5199, strictPort: true },
  build: { outDir: "dist", target: "es2022" },
});