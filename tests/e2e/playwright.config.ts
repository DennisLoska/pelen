import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Project } from "@playwright/test";

const env = process.env;
const runDir = env.PELEN_VERIFY_RUN_DIR;
if (!runDir) throw new Error("Run this through npm run verify:demo");
const list = (value: string | undefined) => (value ?? "").split(",").filter(Boolean);
const here = fileURLToPath(new URL(".", import.meta.url));
const adhocDir = resolve(here, "../../demo/.verify/adhoc");
const journeys = list(env.PELEN_VERIFY_JOURNEYS).map((surface) => `**/${surface}.e2e.ts`);
const adhoc = list(env.PELEN_VERIFY_ADHOC);
const live = Boolean(env.PELEN_VERIFY_LIVE);
// After a failure Playwright saves the page text to error-context.md, which would keep a provider's reply.
if (live) process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";
const desktop = { width: 1280, height: 900 };
const SCHEMES = ["light", "dark"] as const;

/** The same specs run from tests/e2e and, for ad-hoc files, from the gitignored demo/.verify/adhoc. */
function specs(name: string, use: Project["use"]): Project[] {
  const projects: Project[] = [];
  if (journeys.length > 0) projects.push({ name, use, testDir: here, testMatch: journeys });
  if (adhoc.length > 0) projects.push({ name: `${name}-adhoc`, use, testDir: adhocDir, testMatch: adhoc });
  return projects;
}

const projects: Project[] = live
  ? [{ name: "live", testDir: here, testMatch: "**/live.capture.ts", use: { viewport: desktop } }]
  : [
      ...SCHEMES.flatMap((colorScheme) => specs(colorScheme, { colorScheme, viewport: desktop })),
      ...(env.PELEN_VERIFY_RECORD === "1"
        ? (["no-preference", "reduce"] as const).flatMap((reducedMotion) =>
            specs(reducedMotion === "reduce" ? "record-reduced-motion" : "record", {
              colorScheme: "light", viewport: desktop, contextOptions: { reducedMotion },
              launchOptions: { slowMo: 250 }, video: { mode: "on", size: desktop },
            }))
        : []),
      ...(list(env.PELEN_VERIFY_SHOTS).length > 0
        ? SCHEMES.flatMap((colorScheme) => [desktop, { width: 390, height: 844 }].map((viewport): Project => ({
            name: `shots-${colorScheme}-${viewport.width}`, testDir: here, testMatch: "**/shots.capture.ts",
            use: { colorScheme, viewport },
          })))
        : []),
    ];

export default defineConfig({
  projects,
  outputDir: join(runDir, "test-results"),
  fullyParallel: true,
  forbidOnly: Boolean(env.CI),
  retries: 0,
  workers: env.CI ? 2 : 4,
  timeout: live ? 120_000 : 60_000,
  expect: { timeout: 10_000 },
  respectGitIgnore: false,
  reporter: [["line"], ["json", { outputFile: join(runDir, "results.json") }]],
  use: {
    locale: "en-US",
    timezoneId: "UTC",
    trace: live ? "off" : "retain-on-failure",
    screenshot: live ? "off" : "only-on-failure",
  },
});
