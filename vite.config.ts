/**
 * Vite serves the visualizer (src/ui) for npm run dev. The UI is Preact with the automatic JSX runtime; it loads
 * nothing from the network, so a later build can inline it into one offline HTML file.
 */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("./src/ui", import.meta.url)),
  publicDir: false,
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  server: { port: 5173 },
  build: {
    outDir: fileURLToPath(new URL("./dist/ui", import.meta.url)),
    emptyOutDir: true,
  },
});
