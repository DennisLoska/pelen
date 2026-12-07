import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderTailwindCss, renderThemesCss } from "../dist/themes/css.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const outDir = resolve(repoRoot, "dist/themes");
const checkOnly = process.argv.includes("--check");

const targets = [
  { file: resolve(outDir, "themes.css"), content: renderThemesCss() },
  { file: resolve(outDir, "tailwind.css"), content: renderTailwindCss() },
];

if (checkOnly) {
  let drifted = false;
  for (const { file, content } of targets) {
    let existing;
    try {
      existing = readFileSync(file, "utf8");
    } catch {
      console.error(`Missing generated theme CSS: ${file}`);
      drifted = true;
      continue;
    }
    if (existing !== content) {
      console.error(`Generated theme CSS out of date: ${file}`);
      drifted = true;
    }
  }
  if (drifted) {
    process.exit(1);
  }
} else {
  mkdirSync(outDir, { recursive: true });
  for (const { file, content } of targets) {
    writeFileSync(file, content, "utf8");
  }
}
