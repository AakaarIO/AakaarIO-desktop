import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    // The pages that load when they are first shown. Made ready at the start, so that the first
    // look at one does not wait for it, which the browser tests would take for a failure.
    warmup: {
      clientFiles: [
        "./src/builder/Builder.tsx",
        "./src/templates/Templates.tsx",
        "./src/gallery/Gallery.tsx",
      ],
    },
    watch: { ignored: ["**/target/**", "**/crates/**", "**/src-tauri/**", "**/spikes/**"] },
  },
  test: { include: ["src/**/*.test.ts"] },
});
