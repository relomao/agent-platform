import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // 浏览器端不需要 node:crypto（加密仅在服务端进行）；提供桩避免打包报错。
      // @agent-platform/core 不在此别名：交由 node_modules 软链解析到 packages/core 的已编译产物 dist/index.js（CJS），
      // 由 Vite 自动预打包，避免把源码 .ts 直接打进浏览器包。
      "node:crypto": fileURLToPath(new URL("./src/shims/node-crypto.ts", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3001",
    },
  },
});
