/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import pkg from "./package.json" with { type: "json" };

/** Sonner adds its CSS as a <style> element, which the policy blocks. The app imports it instead. */
const sonnerWithoutStyleElement: Plugin = {
  name: "sonner-without-style-element",
  apply: "build",
  transform(code, id) {
    if (!id.endsWith("sonner/dist/index.mjs")) return;
    const changed = code.replace(/^__insertCSS\(/m, "void (");
    if (changed === code) this.error("The call of __insertCSS was not found.");
    return { code: changed, map: null };
  },
};

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { host: "127.0.0.1", port: 8080 },
  preview: { host: "127.0.0.1", port: 8080 },
  plugins: [react(), tailwindcss(), sonnerWithoutStyleElement],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "react-style-singleton": fileURLToPath(
        new URL("./src/lib/style-singleton.ts", import.meta.url)
      ),
    },
  },
  // An inlined font or image would need "data:" in the content security policy.
  build: { assetsInlineLimit: 0 },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/test/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
  },
});
