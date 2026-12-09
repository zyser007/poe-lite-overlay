import { defineConfig } from "vite";

// Tauri expects a fixed dev port and the dist folder for production builds.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2022",
    outDir: "dist",
    rollupOptions: {
      input: {
        overlay: "index.html",
        stash: "stash.html",
      },
    },
  },
});
