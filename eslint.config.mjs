import { builtinModules } from "node:module";
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const bareNodeBuiltinModules = [
  ...new Set(
    builtinModules
      .filter((name) => !name.startsWith("node:"))
      .map((name) => name.split("/")[0]),
  ),
].map(escapeRegex);

const jsTsExts = "{ts,tsx,mts,cts,js,jsx,mjs,cjs}";

const publicApiOnlyPatterns = [
  {
    regex: "^(\\.\\./)+src(/|$)",
    message: "site/ and demo/ must import public @pelen/kit/* specifiers only.",
  },
];

const demoNoTestImportPatterns = [
  {
    regex:
      "^(?:@pelen/kit/testing|vitest|vitest-axe|jest|mocha|ava|uvu|tap|playwright|cypress|jsdom|happy-dom|node:test|bun:test|solid-testing-library|@solidjs/testing-library|@(?:playwright|vitest|jest|testing-library)/[^/]+|(?:jasmine|karma|puppeteer)(?:-[^/]+)?)(?:/|$)",
    message: "demo/ must not import test runners or testing libraries.",
  },
];

const demoBrowserBoundaryPatterns = [
  {
    regex: "^(?:\\.{1,2}/|/)(?:.*/)?server(?:/|$)",
    allowTypeImports: true,
    message: "demo/src/ and demo/shared/ may only import types from demo/server/.",
  },
  {
    regex: `^(?:(?:node|bun):|(?:bun|${bareNodeBuiltinModules.join("|")})(?:/|$))`,
    message:
      "Browser/shared code in demo/src/ and demo/shared/ must not import Node or Bun built-in modules.",
  },
  {
    regex: "^@pelen/kit/(?:server|[^/]+/server|[^/]+/fs|system/native)(?:/|$)",
    message:
      "Browser/shared code in demo/src/ and demo/shared/ must not import server, filesystem, or native @pelen/kit entry points.",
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
    files: [`site/**/*.${jsTsExts}`],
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
    files: [`demo/**/*.${jsTsExts}`],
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
    files: [`demo/src/**/*.${jsTsExts}`, `demo/shared/**/*.${jsTsExts}`],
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
      "@typescript-eslint/no-import-type-side-effects": "error",
      "no-restricted-globals": [
        "error",
        {
          name: "process",
          message:
            "Browser/shared code in demo/src/ and demo/shared/ must not access Node process globals.",
        },
        {
          name: "Bun",
          message:
            "Browser/shared code in demo/src/ and demo/shared/ must not access Bun globals.",
        },
        {
          name: "Deno",
          message:
            "Browser/shared code in demo/src/ and demo/shared/ must not access Deno globals.",
        },
      ],
    },
  },
  {
    files: [`demo/server/**/*.${jsTsExts}`],
    ignores: ["demo/server/security/redact.ts", "demo/server/main.ts"],
    rules: {
      "no-console": "error",
    },
  },
);
