import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const publicApiOnlyPatterns = [
  {
    regex: "^(\\.\\./)+src(/|$)",
    message: "site/ and demo/ must import public @pelen/kit/* specifiers only.",
  },
];

const demoNoTestImportPatterns = [
  {
    regex: "^(?:vitest|node:test|bun:test|@playwright/test|@testing-library/[^/]+|@solidjs/testing-library)(?:/|$)",
    message: "demo/ must not import test runners or testing libraries.",
  },
];

const demoBrowserBoundaryPatterns = [
  {
    regex: "^(?:\\.{1,2}/|/)(?:.*/)?server(?:/|$)",
    allowTypeImports: true,
    message: "demo/src/ may only import types from demo/server/.",
  },
  {
    regex: "^(?:(?:node|bun):|bun$)",
    message: "Browser code in demo/src/ must not import Node or Bun built-in modules.",
  },
  {
    regex: "^@pelen/kit/(?:server|[^/]+/server|[^/]+/fs|system/native)(?:/|$)",
    message: "Browser code in demo/src/ must not import server, filesystem, or native @pelen/kit entry points.",
  },
];

export default defineConfig(
  {
    ignores: [
      "dist/",
      "coverage/",
      "node_modules/",
      "site/dist/**",
      "site/generated/**",
      "demo/dist/**",
      "demo/node_modules/**",
      "demo/data/**",
      "demo/attachments/**",
      "demo/.verify/**",
      "templates/**",
      "tests/fixtures/api-model/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
      },
    },
  },
  {
    files: ["tests/runtimes/**/*.mjs"],
    languageOptions: {
      globals: {
        Deno: "readonly",
      },
    },
  },
  {
    files: ["scripts/consumers/**/*.{mjs,ts}"],
    languageOptions: {
      globals: {
        Bun: "readonly",
        Deno: "readonly",
        fetch: "readonly",
        Request: "readonly",
        Response: "readonly",
        Headers: "readonly",
        URL: "readonly",
        ReadableStream: "readonly",
        TextEncoder: "readonly",
        TextDecoder: "readonly",
        console: "readonly",
        process: "readonly",
      },
    },
  },
  {
    files: ["site/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: publicApiOnlyPatterns,
        },
      ],
    },
  },
  {
    files: ["demo/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [...publicApiOnlyPatterns, ...demoNoTestImportPatterns],
        },
      ],
    },
  },
  {
    files: ["demo/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...publicApiOnlyPatterns,
            ...demoNoTestImportPatterns,
            ...demoBrowserBoundaryPatterns,
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "process",
          message: "Browser code in demo/src/ must not access Node process globals.",
        },
        {
          name: "Bun",
          message: "Browser code in demo/src/ must not access Bun globals.",
        },
        {
          name: "Deno",
          message: "Browser code in demo/src/ must not access Deno globals.",
        },
      ],
    },
  },
  {
    files: ["demo/server/**/*.{ts,tsx}"],
    ignores: ["demo/server/security/redact.ts", "demo/server/main.ts"],
    rules: {
      "no-console": "error",
    },
  },
);
