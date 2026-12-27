// Builds the `@pelen/kit/ui` Entry Point as two ESM bundles:
//   dist/ui/index.jsx  - JSX preserved, consumed via the `solid` export condition
//                        so the app's own Solid compiler (SSR/hydration aware) runs.
//   dist/ui/index.js   - DOM-compiled with babel-preset-solid for plain bundlers.
// Declarations are emitted separately by `tsc -p tsconfig.ui.json`.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { solidPlugin } from "esbuild-plugin-solid";
import { build } from "tsup";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const srcDir = resolve(repoRoot, "src");
const uiSrcDir = resolve(srcDir, "ui");
const outDir = resolve(repoRoot, "dist/ui");

// Sibling Entry Points `@pelen/kit/ui` may depend on. They must stay external so the
// UI shares one theme runtime / chat protocol / system telemetry / eval instance with the consumer app.
const SELF_ENTRY_POINTS = new Map([
  [resolve(srcDir, "themes/index"), "@pelen/kit/themes"],
  [resolve(srcDir, "chat/index"), "@pelen/kit/chat"],
  [resolve(srcDir, "system/index"), "@pelen/kit/system"],
  [resolve(srcDir, "eval/index"), "@pelen/kit/eval"],
]);

const EXTERNAL = [
  "solid-js",
  "solid-js/web",
  "solid-js/store",
  /^@kobalte\/core/,
  "clsx",
  "tailwind-merge",
  "class-variance-authority",
  "onnxruntime-web",
  "@pelen/kit/themes",
  "@pelen/kit/chat",
  "@pelen/kit/system",
  "@pelen/kit/eval",
];

/** @type {import("esbuild").Plugin} */
const selfRef = {
  name: "pelen-self-ref",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^\.\.?\// }, (args) => {
      const target = resolve(args.resolveDir, args.path);
      if (target === uiSrcDir || target.startsWith(`${uiSrcDir}/`)) {
        return undefined;
      }
      const stem = target.replace(/\.(?:[cm]?[jt]sx?)$/, "");
      const specifier = SELF_ENTRY_POINTS.get(stem);
      if (specifier) {
        return { path: specifier, external: true };
      }
      return {
        errors: [
          {
            text: `src/ui may only import ../themes/index.js, ../chat/index.js, ../system/index.js, or ../eval/index.js outside src/ui (got ${relative(repoRoot, target)} from ${relative(repoRoot, args.importer)})`,
          },
        ],
      };
    });
  },
};

/** @param {{ jsx: "preserve" | "dom" }} mode */
async function buildVariant({ jsx }) {
  const preserve = jsx === "preserve";
  await build({
    entry: { index: resolve(uiSrcDir, "index.ts") },
    outDir,
    format: ["esm"],
    platform: "browser",
    target: "es2022",
    sourcemap: true,
    splitting: false,
    treeshake: false,
    clean: false,
    dts: false,
    silent: true,
    tsconfig: resolve(repoRoot, "tsconfig.json"),
    external: EXTERNAL,
    outExtension: () => ({ js: preserve ? ".jsx" : ".js" }),
    esbuildPlugins: preserve
      ? [selfRef]
      : [selfRef, solidPlugin({ solid: { generate: "dom" } })],
    esbuildOptions(options) {
      if (preserve) {
        options.jsx = "preserve";
      }
    },
  });
}

mkdirSync(outDir, { recursive: true });
await buildVariant({ jsx: "preserve" });
await buildVariant({ jsx: "dom" });
copyFileSync(resolve(uiSrcDir, "tailwind.css"), resolve(outDir, "tailwind.css"));
console.log("Built dist/ui/index.jsx, dist/ui/index.js, and dist/ui/tailwind.css");
