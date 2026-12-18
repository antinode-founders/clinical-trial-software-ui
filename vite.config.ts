import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The backend (rig or simulator) listens on BACKEND_URL. In development the dev
// server forwards API calls to it, so the browser sees a single origin.
const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { "/antinode.trial.v1.": { target: backend, changeOrigin: true } },
  },
  // e2e/ is the hardware-in-the-loop test (pytest); its .venv holds Playwright's own spec templates.
  test: { environment: "node", exclude: [...configDefaults.exclude, "e2e/**"] },
});
