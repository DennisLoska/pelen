import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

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
    files: ["site/**/*.{ts,tsx}", "demo/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(\\.\\./)+src(/|$)",
              message: "site/ and demo/ must import public @pelen/kit/* specifiers only.",
            },
          ],
        },
      ],
    },
  },
);
