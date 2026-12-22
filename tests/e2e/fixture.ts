import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { startDemoServer, type DemoServer, type LiveProvider, type Scenario } from "../../scripts/lib/demo-server.mjs";
import { SURFACES, type SurfaceId } from "../../scripts/lib/verification-matrix.mjs";
import { AXE_ALLOWLIST } from "./axe-allowlist.js";

export { expect };
const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

export interface PageGuard {
  /** Allows 5xx responses, failed requests and their console errors for URLs containing `urlPart`. */
  expectFailure(urlPart: string): void;
}
interface Fixtures {
  /** Seed Scenario of this test's private database. */
  scenario: Scenario;
  /** False only for captures, which must also work against an older base. */
  strict: boolean;
  demo: DemoServer;
  guard: PageGuard;
  /** Opens a Demo Surface and waits for its heading and the expected theme. */
  open: (surface: SurfaceId) => Promise<void>;
  /** Restarts the server on the same database, then reopens the surface. */
  restart: (surface: SurfaceId) => Promise<void>;
  /** Fails on serious or critical axe violations that are not in the allowlist. */
  checkA11y: (surface: SurfaceId) => Promise<void>;
}

export const test = base.extend<Fixtures>({
  scenario: [(process.env.PELEN_VERIFY_SCENARIO as Scenario | undefined) ?? "default", { option: true }],
  strict: [true, { option: true }],
  demo: async ({ scenario }, use, testInfo) => {
    const live = process.env.PELEN_VERIFY_LIVE as LiveProvider | undefined;
    const demo = await startDemoServer({
      demoRoot: process.env.PELEN_VERIFY_DEMO_ROOT ?? resolve(repoRoot, "demo"),
      repoRoot,
      runId: process.env.PELEN_VERIFY_RUN_ID ?? "manual",
      ownerPid: Number(process.env.PELEN_VERIFY_OWNER_PID ?? process.pid),
      scenario,
      ...(live ? { live } : {}),
    });
    try {
      await use(demo);
      if (!live && testInfo.status !== testInfo.expectedStatus) {
        await testInfo.attach("server.log", { body: demo.output(), contentType: "text/plain" });
      }
    } finally {
      await demo.stop();
    }
  },
  baseURL: async ({ demo }, use) => use(demo.baseURL),
  guard: [async ({ page, strict }, use) => {
    const allowed: string[] = [];
    const problems: { url: string; text: string }[] = [];
    page.on("pageerror", (error) => problems.push({ url: "", text: `uncaught ${error.message}` }));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push({ url: message.location().url, text: `console.error ${message.text()}` });
    });
    page.on("response", (response) => {
      if (response.status() >= 500) problems.push({ url: response.url(), text: `HTTP ${response.status()} ${response.url()}` });
    });
    await use({ expectFailure: (urlPart) => void allowed.push(urlPart) });
    const unexpected = problems.filter(({ url }) => !allowed.some((part) => url.includes(part)));
    if (strict) expect(unexpected.map(({ text }) => text)).toEqual([]);
  }, { auto: true }],
  open: async ({ page, colorScheme, strict }, use) => {
    await use(async (surface) => {
      const { path, heading } = SURFACES.find((item) => item.id === surface)!;
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      if (strict) await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme === "dark" ? "matte-black" : "light");
    });
  },
  restart: async ({ page, demo, open }, use) => {
    await use(async (surface) => {
      // Leave first: the open telemetry stream would otherwise log a connection error.
      await page.goto("about:blank");
      await demo.restart();
      await open(surface);
    });
  },
  checkA11y: async ({ page }, use) => {
    await use(async (surface) => {
      await settle(page);
      await page.addScriptTag({ content: axeSource });
      const violations = await page.evaluate(async () => {
        const { axe } = window as unknown as {
          axe: { run(): Promise<{ violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[] }> };
        };
        return (await axe.run()).violations
          .filter((item) => item.impact === "serious" || item.impact === "critical")
          .flatMap((item) => item.nodes.map((node) => ({ rule: item.id, target: node.target.join(" ") })));
      });
      const unexpected = violations.filter(({ rule, target }) => !AXE_ALLOWLIST.some((entry) =>
        entry.surface === surface && entry.rule === rule && target.includes(entry.target)));
      expect(unexpected).toEqual([]);
    });
  },
});

/** Waits until finite CSS animations end, so contrast and screenshots are stable. */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finite = document.getAnimations().filter((item) => item.effect?.getTiming().iterations !== Infinity);
    await Promise.all(finite.map((item) => item.finished.catch(() => undefined)));
  });
}

/** Sends a chat message and waits until `turns` finished replies are in the thread. */
export async function sendChat(page: Page, text: string, turns = 1, options?: { timeout: number }): Promise<Locator> {
  const thread = page.getByRole("log");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(thread.getByRole("button", { name: "Copy message" })).toHaveCount(turns, options);
  return thread;
}

export type Failure = "http-500" | "network" | "truncated-stream";
/** Makes requests to `url` (a Playwright glob) fail until `page.unroute(url)`. */
export async function injectFailure(page: Page, url: string, failure: Failure): Promise<void> {
  await page.route(url, async (route) => {
    if (failure === "network") return route.abort("failed");
    if (failure === "http-500") {
      return route.fulfill({ status: 500, json: { error: { code: "internal", message: "Injected failure.", retryable: true } } });
    }
    const response = await route.fetch();
    const events = (await response.text()).split("\n\n");
    return route.fulfill({ response, body: events.slice(0, Math.ceil(events.length / 2)).join("\n\n") + "\n\n" });
  });
}
