import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Locator, type Page, type Request } from "@playwright/test";
import { startDemoServer, type DemoServer, type LiveProvider, type Scenario } from "../../scripts/lib/demo-server.mjs";
import { SURFACES, type SurfaceId } from "../../scripts/lib/verification-matrix.mjs";
import { AXE_ALLOWLIST } from "./axe-allowlist.js";

export { expect };
/** The telemetry strip of the shell: its values, and even its number of rows, differ in every run. */
export const TELEMETRY_STRIP = ":has(> [data-metric])";
const TELEMETRY_MASK_ID = "pelen-telemetry-mask";
const TELEMETRY_MASK_CSS = [
  `${TELEMETRY_STRIP} { visibility: hidden !important; height: 4rem !important; overflow: hidden !important; position: relative !important; }`,
  `${TELEMETRY_STRIP}::after { content: ""; position: absolute; inset: 0; background: #808080; border-radius: inherit; visibility: visible !important; }`,
].join("\n");
const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");

/** True when a recording spec may be published without host telemetry. */
export function shouldMaskTelemetry(projectName: string, filePath: string): boolean {
  return projectName.startsWith("record") && basename(filePath) !== "system.e2e.ts";
}

/** Injects the telemetry mask stylesheet as soon as a root node exists, before first paint. */
function installTelemetryMask({ id, css }: { id: string; css: string }): void {
  const attach = (): boolean => {
    if (document.getElementById(id)) return true;
    const root = document.head ?? document.documentElement;
    if (!root) return false;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = css;
    root.appendChild(style);
    return true;
  };
  if (attach()) return;
  const observer = new MutationObserver(() => {
    if (attach()) observer.disconnect();
  });
  observer.observe(document, { childList: true });
  document.addEventListener("DOMContentLoaded", () => {
    attach();
    observer.disconnect();
  }, { once: true });
}
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const PENDING_API_TIMEOUT_MS = 2_000;
const pathOf = (url: string) => (URL.canParse(url) ? new URL(url).pathname : "");
const describeRequest = (request: Request) => `${request.method()} ${request.url()}`;

/** Every API request ends, except the `/stream` GETs, which stay open as long as their view. */
function isTracked(request: Request): boolean {
  const path = pathOf(request.url());
  return path.startsWith("/api/") && !(request.method() === "GET" && path.endsWith("/stream"));
}

export interface PageGuard {
  /** Allows 5xx responses, failed or unfinished requests and their console errors for one exact pathname, e.g. `"/api/chat"`. */
  expectFailure(pathname: string): void;
  /** API requests still waiting for their response; an event stream counts until its headers arrive. */
  pendingRequests(): string[];
}
interface Fixtures {
  /** Seed Scenario of this test's private database. */
  scenario: Scenario;
  /** False only for captures, which must also work against an older base. */
  strict: boolean;
  demo: DemoServer;
  guard: PageGuard;
  /** Opens a Demo Surface and waits for its heading and the expected theme; captures accept any heading text. */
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
  guard: [async ({ context, strict }, use, testInfo) => {
    if (shouldMaskTelemetry(testInfo.project.name, testInfo.file)) {
      await context.addInitScript(installTelemetryMask, { id: TELEMETRY_MASK_ID, css: TELEMETRY_MASK_CSS });
    }
    const allowed = new Set<string>();
    const problems: { path: string; text: string }[] = [];
    const pending = new Set<Request>();
    const report = (url: string, text: string) => void problems.push({ path: pathOf(url), text });

    context.on("weberror", (webError) => report("", `uncaught ${webError.error().message}`));
    context.on("console", (message) => {
      if (message.type() === "error") report(message.location().url, `console.error ${message.text()}`);
    });
    context.on("request", (request) => {
      if (isTracked(request)) pending.add(request);
    });
    context.on("requestfinished", (request) => pending.delete(request));
    context.on("requestfailed", (request) => pending.delete(request));
    context.on("response", (response) => {
      if (response.headers()["content-type"]?.includes("text/event-stream")) pending.delete(response.request());
      if (response.status() >= 500) report(response.url(), `HTTP ${response.status()} ${response.url()}`);
    });

    await use({
      expectFailure(pathname) {
        if (!/^\/[^*?#]*$/.test(pathname)) {
          throw new Error(`expectFailure needs an exact pathname such as "/api/chat", not ${JSON.stringify(pathname)}`);
        }
        allowed.add(pathname);
      },
      pendingRequests: () => Array.from(pending, describeRequest),
    });
    if (!strict) return;
    // A response that arrives after the last assertion still counts, and so does one that never does.
    await expect.poll(() => pending.size, { timeout: PENDING_API_TIMEOUT_MS, intervals: [50] }).toBe(0).catch(() => undefined);
    for (const request of pending) report(request.url(), `no response within ${PENDING_API_TIMEOUT_MS} ms: ${describeRequest(request)}`);
    expect(problems.filter(({ path }) => !allowed.has(path)).map(({ text }) => text)).toEqual([]);
  }, { auto: true }],
  open: async ({ page, colorScheme, strict }, use, testInfo) => {
    await use(async (surface) => {
      const { path, heading } = SURFACES.find((item) => item.id === surface)!;
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, ...(strict ? { name: heading } : {}) })).toBeVisible();
      if (strict) await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme === "dark" ? "matte-black" : "light");
      if (shouldMaskTelemetry(testInfo.project.name, testInfo.file) && surface !== "system") {
        await expect(page.locator(`#${TELEMETRY_MASK_ID}`)).toBeAttached();
        const metric = page.locator("[data-metric]").first();
        await metric.waitFor({ state: "attached" });
        await expect(metric).toBeHidden();
        await expect(metric).toHaveCSS("visibility", "hidden");
      }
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
  checkA11y: async ({ page, colorScheme }, use) => {
    await use(async (surface) => {
      await settle(page);
      await page.addScriptTag({ content: axeSource });
      const allowed = AXE_ALLOWLIST.filter(
        (entry) =>
          entry.surface === surface &&
          (entry.scheme === undefined || entry.scheme === colorScheme),
      );
      const unexpected = await page.evaluate(async (entries) => {
        const { axe } = window as unknown as {
          axe: {
            run(): Promise<{
              violations: {
                id: string;
                impact: string | null;
                nodes: { target: (string | string[])[] }[];
              }[];
            }>;
          };
        };
        const resolveNode = (target: (string | string[])[]): Element | null => {
          if (target.length !== 1) return null;
          const segment = target[0];
          if (typeof segment === "string") return document.querySelector(segment);
          if (!segment) return null;
          let root: Document | ShadowRoot = document;
          let el: Element | null = null;
          for (const selector of segment) {
            el = root.querySelector(selector);
            if (!el) return null;
            if (el.shadowRoot) root = el.shadowRoot;
          }
          return el;
        };
        return (await axe.run()).violations
          .filter((item) => item.impact === "serious" || item.impact === "critical")
          .flatMap((item) =>
            item.nodes.flatMap((node) => {
              const targetText = node.target.flat().join(" ");
              const element = resolveNode(node.target);
              const accepted = entries.some((entry) => {
                if (entry.rule !== item.id || !element?.closest(entry.within)) return false;
                if (targetText.includes(entry.target)) return true;
                try {
                  return element.matches(entry.target);
                } catch {
                  return false;
                }
              });
              return accepted ? [] : [{ rule: item.id, target: targetText }];
            }),
          );
      }, allowed);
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
