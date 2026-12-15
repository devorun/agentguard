import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The panel imports the server's pure modules (canonical JSON, receipt, MCP format) from ../src as shared code.
export default defineConfig({
  plugins: [react()],
  // dev only: same-origin /api like the Vercel site, forwarded to the public site
  server: { fs: { allow: [".."] }, proxy: { "/api": { target: "https://agentguard-gate.vercel.app", changeOrigin: true } } },
  build: { outDir: "dist", sourcemap: false },
});
