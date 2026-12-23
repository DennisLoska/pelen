import { fileURLToPath } from "node:url";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      reporter: ["text", "html", "json-summary"],
      thresholds: {
        lines: 90,
        branches: 85,
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/**/*.dom.test.ts", "tests/ui/**", "tests/integration/**", "node_modules/**", "demo/**", "site/**"],
        },
      },
      {
        extends: true,
        resolve: {
          alias: [
            { find: /^@pelen\/kit$/, replacement: fileURLToPath(new URL("./dist/index.js", import.meta.url)) },
            { find: /^@pelen\/kit\/(.+)$/, replacement: fileURLToPath(new URL("./dist/$1/index.js", import.meta.url)) },
          ],
        },
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: 20_000,
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["tests/**/*.dom.test.ts"],
        },
      },
      {
        extends: true,
        plugins: [solid()],
        resolve: {
          conditions: ["development", "browser"],
          alias: [
            {
              find: /^@pelen\/kit\/(themes|chat|system|eval)$/,
              replacement: fileURLToPath(new URL("./dist/$1/index.js", import.meta.url)),
            },
          ],
        },
        test: {
          name: "ui",
          environment: "jsdom",
          include: ["tests/ui/**/*.test.tsx"],
          setupFiles: ["tests/ui/setup.ts"],
          server: {
            deps: {
              inline: [/solid-js/, /@kobalte\/core/],
            },
          },
        },
      },
    ],
  },
});
