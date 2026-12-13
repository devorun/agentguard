import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The panel imports the server's pure modules (canonical JSON, receipt, MCP format) from ../src as shared code.
export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: [".."] } },
  build: { outDir: "dist", sourcemap: false },
});
