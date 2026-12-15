import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    // Pure logic tests run in node. Component tests opt in to a DOM with a
    // `// @vitest-environment jsdom` docblock at the top of the file.
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Switches this computer's own engines off for every test (see the file).
    setupFiles: ["./src/test/setup.ts"],
    exclude: ["node_modules", ".next", ".next-*"],
    testTimeout: 20000,
  },
});
