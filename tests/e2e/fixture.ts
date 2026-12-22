import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  expect,
  test as base,
  type ConsoleMessage,
  type Locator,
  type Page,
  type Request,
  type Response,
  type WebError,
} from "@playwright/test";
import { startDemoServer, type DemoServer, type LiveProvider, type Scenario } from "../../scripts/lib/demo-server.mjs";
import { SURFACES, type SurfaceId } from "../../scripts/lib/verification-matrix.mjs";
import { AXE_ALLOWLIST } from "./axe-allowlist.js";

export { expect };
const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const PENDING_API_TIMEOUT_MS = 2_000;
const REGEX_META = /[.+?^${}()|[\]\\]/g;
const GLOB_META = /[*{}?\\]/;

function globToRegExp(glob: string): RegExp {
  const tokens: string[] = ["^"];
  let inGroup = false;
  const chars = [...glob];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i]!;
    if (c === "\\" && i + 1 < chars.length) {
      tokens.push(chars[++i]!.replace(REGEX_META, "\\$&"));
      continue;
    }
    if (c === "*") {
      const prev = chars[i - 1];
      let stars = 1;
      while (chars[i + 1] === "*") {
        stars += 1;
        i += 1;
      }
      if (stars > 1) {
        if (chars[i + 1] === "/") {
          tokens.push(prev === "/" ? "((.+/)|)" : "(.*/)");
          i += 1;
        } else {
          tokens.push("(.*)");
        }
      } else {
        tokens.push("([^/]*)");
      }
      continue;
    }
    if (c === "{") {
      if (inGroup) throw new Error(`Invalid glob pattern ${JSON.stringify(glob)}: nested '{' is not supported`);
      inGroup = true;
      tokens.push("(");
    } else if (c === "}") {
      if (!inGroup) throw new Error(`Invalid glob pattern ${JSON.stringify(glob)}: unmatched '}'`);
      inGroup = false;
      tokens.push(")");
    } else if (c === "," && inGroup) {
      tokens.push("|");
    } else {
      tokens.push(c.replace(REGEX_META, "\\$&"));
    }
  }
  if (inGroup) throw new Error(`Invalid glob pattern ${JSON.stringify(glob)}: unmatched '{'`);
  tokens.push("$");
  return new RegExp(tokens.join(""));
}

// Matches an exact pathname ("/api/chat") or a Playwright URL glob (e.g. "**/api/chat").
function compileUrlMatcher(pattern: string): (url: string) => boolean {
  if (pattern.startsWith("/") && !GLOB_META.test(pattern)) {
    return (url) => {
      try {
        return new URL(url).pathname === pattern;
      } catch {
        return false;
      }
    };
  }
  const regex = globToRegExp(pattern);
  if (pattern.startsWith("/")) {
    const hasQuery = pattern.includes("?");
    return (url) => {
      try {
        const parsed = new URL(url);
        return regex.test(hasQuery ? `${parsed.pathname}${parsed.search}` : parsed.pathname);
      } catch {
        return false;
      }
    };
  }
  return (url) => Boolean(url) && regex.test(url);
}

function isNonStreamingApiRequest(request: Request): boolean {
  let pathname: string;
  try {
    pathname = new URL(request.url()).pathname;
  } catch {
    return false;
  }
  if (!pathname.startsWith("/api/")) return false;
  if (pathname === "/api/chat" || pathname === "/api/eval/copilot" || pathname.endsWith("/stream")) {
    return false;
  }
  const accept = request.headers().accept ?? "";
  return !accept.includes("text/event-stream");
}

export interface PageGuard {
  /**
   * Allows 5xx responses, failed requests and their console errors for URLs matching `pattern`:
   * either an exact pathname (e.g. `"/api/chat"`) or the same Playwright URL glob used by {@link injectFailure}.
   */
  expectFailure(pattern: string): void;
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
  guard: [async ({ context, strict }, use) => {
    const allowed: ((url: string) => boolean)[] = [];
    const problems: { url: string; text: string }[] = [];
    const pending = new Set<Request>();
    let notifyIdle: (() => void) | undefined;

    const settlePending = (request: Request) => {
      if (pending.delete(request) && pending.size === 0) {
        notifyIdle?.();
        notifyIdle = undefined;
      }
    };
    const onWebError = (webError: WebError) => {
      problems.push({ url: "", text: `uncaught ${webError.error().message}` });
    };
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() === "error") {
        problems.push({ url: message.location().url, text: `console.error ${message.text()}` });
      }
    };
    const onRequest = (request: Request) => {
      if (isNonStreamingApiRequest(request)) pending.add(request);
    };
    const onRequestSettled = (request: Request) => settlePending(request);
    const onResponse = (response: Response) => {
      const contentType = response.headers()["content-type"] ?? "";
      if (contentType.includes("text/event-stream")) settlePending(response.request());
      if (response.status() >= 500) {
        problems.push({ url: response.url(), text: `HTTP ${response.status()} ${response.url()}` });
      }
    };

    context.on("weberror", onWebError);
    context.on("console", onConsole);
    context.on("request", onRequest);
    context.on("requestfinished", onRequestSettled);
    context.on("requestfailed", onRequestSettled);
    context.on("response", onResponse);

    try {
      await use({ expectFailure: (pattern) => void allowed.push(compileUrlMatcher(pattern)) });
      if (strict && pending.size > 0) {
        await new Promise<void>((resolveWait) => {
          const timer = setTimeout(() => {
            notifyIdle = undefined;
            resolveWait();
          }, PENDING_API_TIMEOUT_MS);
          notifyIdle = () => {
            clearTimeout(timer);
            resolveWait();
          };
        });
      }
    } finally {
      context.off("weberror", onWebError);
      context.off("console", onConsole);
      context.off("request", onRequest);
      context.off("requestfinished", onRequestSettled);
      context.off("requestfailed", onRequestSettled);
      context.off("response", onResponse);
    }

    const unexpected = problems.filter(({ url }) => !allowed.some((matches) => matches(url)));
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
              const accepted = entries.some(
                (entry) =>
                  entry.rule === item.id &&
                  targetText.includes(entry.target) &&
                  Boolean(element?.closest(entry.within)),
              );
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
