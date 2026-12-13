import { describe, expect, it } from "vitest";
import { GATES, type GeneratorConfig } from "../../scripts/lib/docs-sync/index.mjs";
import { findingsOf, fixtureContext, pick } from "./helpers.js";

const ARTIFACTS = new Map([["llms.txt", "# pelen\nA\n"], ["llms-full.txt", "full\n"]]);
const generators: GeneratorConfig[] = [{ id: "site-artifacts", kind: "deterministic", outDir: "site/generated", generate: async () => ARTIFACTS }];
const siteLive = { baseUrl: "https://pelen.dev/", files: ["llms.txt"], retryDelayMs: 30_000, generator: "site-artifacts" };

function fakeFetch(bodies: (string | number | Error)[]) {
  const urls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    urls.push(String(input));
    const next = bodies.shift();
    if (next instanceof Error) throw next;
    if (typeof next === "number") return new Response("", { status: next });
    return new Response(next ?? "", { status: 200 });
  }) as typeof fetch;
  return { fn, urls };
}
async function live(bodies: (string | number | Error)[]) {
  const sleeps: number[] = [];
  const fetcher = fakeFetch(bodies);
  const out = await findingsOf("site-live", fixtureContext({}, {
    now: new Date("2026-12-14T06:17:00Z"), fetch: fetcher.fn, sleep: async (ms) => { sleeps.push(ms); },
    config: { generators, siteLive },
  }));
  return { out, sleeps, urls: fetcher.urls };
}

describe("site-live gate", () => {
  it("is off by default", () => {
    expect(GATES.find((g) => g.id === "site-live")!.defaultOn).toBe(false);
  });

  it("reports SITE_STALE when two cache-busted fetches 30 s apart both differ", async () => {
    const { out, sleeps, urls } = await live(["# pelen\nOLD\n", "# pelen\nOLD\n"]);
    expect(out.map(pick)).toEqual([{ gate: "site-live", severity: "error", code: "SITE_STALE", file: "site/generated/llms.txt", line: 2, column: undefined }]);
    expect(out[0]!.message).toContain("https://pelen.dev/llms.txt");
    expect(out[0]!.fix).toBe("pelen.dev is behind main: re-run the Pages workflow (workflow_dispatch); see `.agents/skills/pelen-site-deploy`.");
    expect(sleeps).toEqual([30_000]);
    expect(urls).toHaveLength(2);
    for (const url of urls) expect(url).toMatch(/^https:\/\/pelen\.dev\/llms\.txt\?docs-drift=\d+-[12]$/);
  });

  it("passes when the second fetch matches, or the first", async () => {
    expect((await live(["stale\n", "# pelen\nA\n"])).out).toEqual([]);
    const first = await live(["# pelen\nA\n"]);
    expect(first.out).toEqual([]);
    expect(first.sleeps).toEqual([]);
  });

  it("downgrades network and HTTP failures to SITE_UNREACHABLE warnings", async () => {
    expect((await live([new Error("getaddrinfo ENOTFOUND")])).out.map((f) => [f.severity, f.code])).toEqual([["warning", "SITE_UNREACHABLE"]]);
    expect((await live([503])).out.map((f) => [f.severity, f.code])).toEqual([["warning", "SITE_UNREACHABLE"]]);
  });

  it("says \"on retry\" unless both attempts were 404/410, and recovers or warns on the retry (A6)", async () => {
    expect((await live([404, "# pelen\nA\n"])).out).toEqual([]);
    const flaky = await live([404, 503]);
    expect(flaky.out.map((f) => [f.severity, f.code])).toEqual([["warning", "SITE_UNREACHABLE"]]);
    const gone = await live(["# pelen\nOLD\n", 404]);
    expect(gone.out.map((f) => [f.severity, f.code])).toEqual([["error", "SITE_STALE"]]);
    expect(gone.out[0]!.message).toContain("on retry");
    expect(gone.out[0]!.message).not.toContain("two fetches");
    const both = await live([404, 404]);
    expect(both.out[0]!.message).toContain("on two fetches");
  });

  it("reports a throwing artifact generator as one GENERATED_FAILED error (H4)", async () => {
    const throwing: GeneratorConfig[] = [
      {
        id: "site-artifacts",
        kind: "deterministic",
        outDir: "site/generated",
        generate: async () => {
          throw new Error(`extract-api failed: props interfaces not exported ${"x".repeat(2_000)}`);
        },
      },
    ];
    const ctx = fixtureContext({}, {
      now: new Date("2026-12-14T06:17:00Z"),
      fetch: fakeFetch(["# pelen\nA\n"]).fn,
      sleep: async () => {},
      config: { generators: throwing, siteLive },
    });
    await expect(findingsOf("site-live", ctx)).resolves.toEqual([
      expect.objectContaining({ gate: "site-live", severity: "error", code: "GENERATED_FAILED", file: "site/generated" }),
    ]);
    const [failed] = await findingsOf("site-live", ctx);
    expect(failed!.message.length).toBeLessThan(600);
  });

  it("passes an abort signal to fetch and treats 404/410 as SITE_STALE after the retry (H5)", async () => {
    const attempt = async (status: number) => {
      const signals: (AbortSignal | null | undefined)[] = [];
      const fetcher = (async (_input: string | URL | Request, init?: RequestInit) => {
        signals.push(init?.signal);
        return new Response("", { status });
      }) as typeof fetch;
      const sleeps: number[] = [];
      const out = await findingsOf("site-live", fixtureContext({}, {
        now: new Date("2026-12-14T06:17:00Z"),
        fetch: fetcher,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        config: { generators, siteLive },
      }));
      return { out, sleeps, signals };
    };
    for (const status of [404, 410]) {
      const { out, sleeps, signals } = await attempt(status);
      expect(out.map((f) => [f.severity, f.code])).toEqual([["error", "SITE_STALE"]]);
      expect(sleeps).toEqual([30_000]);
      expect(signals).toHaveLength(2);
      for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
      expect(signals[0]).not.toBe(signals[1]);
    }
  });
});
