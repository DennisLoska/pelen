import { EventEmitter } from "node:events";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONSUMER_STOP_PACKAGES,
  DENO_BASE_FLAGS,
  DENO_CHECK_TIMEOUT_MS,
  DENO_CONSUMER_TIMEOUT_MS,
  EDGE_CONDITION_SETS,
  NODE_ONLY_GLOBALS,
  createSandboxTimers,
  createWebGlobalsContext,
  prefixError,
  runEdgeWorker,
  trapHostFailures,
  verifyDenoConsumer,
  withDeadline,
} from "../../scripts/lib/runtime-consumers.mjs";
import {
  assertChatResponse,
  CONSUMER_STOP_PACKAGES as COPIED_STOP_PACKAGES,
  SMOKE_TEXT,
} from "../../scripts/consumers/smoke-protocol.mjs";

const EXPECTED_CANARY_KEY = "sk-test-canary-runtime-smoke";

const listenerCount = (events: EventEmitter) =>
  events.listenerCount("unhandledRejection") + events.listenerCount("uncaughtException");

afterEach(() => {
  vi.useRealTimers();
});

describe("assertChatResponse", () => {
  const delta = `data: ${JSON.stringify({ type: "delta", text: SMOKE_TEXT })}\n\n`;
  const done = 'data: {"type":"done","finishReason":"stop"}\n\n';
  const session = 'data: {"type":"session","sessionId":"s1","messageId":"m1"}\n\n';
  const error = 'data: {"type":"error","code":"internal","message":"failed"}\n\n';
  const aborted = 'data: {"type":"aborted"}\n\n';
  const eventStream = (body: string) => new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });

  it("accepts a delta followed by done", async () => {
    await expect(assertChatResponse(eventStream(delta + done), "test")).resolves.toBeUndefined();
  });

  it("accepts a session and smoke delta followed by done", async () => {
    await expect(assertChatResponse(eventStream(session + delta + done), "test")).resolves.toBeUndefined();
  });

  it.each(["length", "tool_limit"])("accepts a done event with finish reason %s and metadata", async (finishReason) => {
    const payload = {
      type: "done",
      finishReason,
      route: { provider: "openai", model: "test-model" },
      usage: { outputTokens: 2 },
    };
    const body = `${delta}data: ${JSON.stringify(payload)}\n\n`;

    await expect(assertChatResponse(eventStream(body), "test")).resolves.toBeUndefined();
  });

  it("joins delta text across CRLF frames and accepts a case-insensitive content type", async () => {
    const body = [
      'data: {"type":"delta",',
      `data: "text":${JSON.stringify(SMOKE_TEXT.slice(0, 5))}}`,
      "",
      `data:${JSON.stringify({ type: "delta", text: SMOKE_TEXT.slice(5) })}`,
      "",
    ].join("\r\n") + "\r\n" + done.replaceAll("\n", "\r\n");
    const response = new Response(body, { headers: { "content-type": "Text/Event-Stream; charset=utf-8" } });

    await expect(assertChatResponse(response, "test")).resolves.toBeUndefined();
  });

  it("rejects a response with a non-200 status", async () => {
    const response = new Response(delta + done, { status: 201, headers: { "content-type": "text/event-stream" } });

    await expect(assertChatResponse(response, "test")).rejects.toThrow(/status 201/);
  });

  it("rejects a JSON response containing the smoke text", async () => {
    const response = new Response(JSON.stringify({ text: SMOKE_TEXT }), {
      headers: { "content-type": "application/json" },
    });

    await expect(assertChatResponse(response, "test")).rejects.toThrow(/content-type/);
  });

  it.each([
    { suffix: "without done", body: delta + error },
    { suffix: "before done", body: delta + error + done },
    { suffix: "after done", body: delta + done + error },
  ])("rejects an error event $suffix", async ({ body }) => {
    await expect(assertChatResponse(eventStream(body), "test")).rejects.toThrow(/error event/);
  });

  it.each([
    { suffix: "without done", body: delta + aborted },
    { suffix: "before done", body: delta + aborted + done },
    { suffix: "after done", body: delta + done + aborted },
  ])("rejects an aborted event $suffix", async ({ body }) => {
    await expect(assertChatResponse(eventStream(body), "test")).rejects.toThrow(/aborted event/);
  });

  it.each([
    { name: "the smoke delta", body: done + delta },
    { name: "a second done", body: delta + done + done },
    { name: "an empty delta", body: delta + done + 'data: {"type":"delta","text":""}\n\n' },
    { name: "a session event", body: delta + done + session },
    { name: "a session event after a CR-delimited comment", body: delta + done + ": keep-alive\r" + session.replaceAll("\n", "\r") },
  ])("rejects $name after done", async ({ body }) => {
    await expect(assertChatResponse(eventStream(body), "test")).rejects.toThrow(/after done/);
  });

  it.each([
    { name: "no finish reason", data: '{"type":"done"}' },
    { name: "an unknown finish reason", data: '{"type":"done","finishReason":"error"}' },
    { name: "a non-string finish reason", data: '{"type":"done","finishReason":1}' },
    { name: "an incomplete route", data: '{"type":"done","finishReason":"stop","route":{"provider":"openai"}}' },
    { name: "an array for usage", data: '{"type":"done","finishReason":"stop","usage":[]}' },
    { name: "non-numeric usage", data: '{"type":"done","finishReason":"stop","usage":{"inputTokens":"1"}}' },
    { name: "non-finite usage", data: '{"type":"done","finishReason":"stop","usage":{"outputTokens":1e309}}' },
    { name: "null token usage", data: '{"type":"done","finishReason":"stop","usage":{"totalTokens":null}}' },
  ])("rejects a done event with $name", async ({ data }) => {
    await expect(assertChatResponse(eventStream(`${delta}data: ${data}\n\n`), "test"))
      .rejects.toThrow(/invalid done event/);
  });

  it("rejects a stream missing done", async () => {
    await expect(assertChatResponse(eventStream(delta), "test")).rejects.toThrow(/missing done/);
  });

  it("rejects smoke text outside delta events", async () => {
    const body = `: ${JSON.stringify({ text: SMOKE_TEXT })}\n\n${done}`;

    await expect(assertChatResponse(eventStream(body), "test")).rejects.toThrow(/delta text/);
  });

  it("rejects a canary key in an SSE comment", async () => {
    const body = `${delta}${done}: ${EXPECTED_CANARY_KEY}\n\n`;

    await expect(assertChatResponse(eventStream(body), "test")).rejects.toThrow(/canary key leaked/);
  });
});

describe("withDeadline", () => {
  it("resolves with the work's value and clears its timer", async () => {
    vi.useFakeTimers();
    await expect(withDeadline(async () => "done", 1_000, "late")).resolves.toBe("done");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects with the message once the deadline passes", async () => {
    vi.useFakeTimers();
    const pending = withDeadline(() => new Promise(() => {}), 1_000, "Edge workerd: timed out");
    const assertion = expect(pending).rejects.toThrow("Edge workerd: timed out");
    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("propagates the work's own rejection (sync or async) and clears its timer", async () => {
    vi.useFakeTimers();
    await expect(withDeadline(() => Promise.reject(new Error("boom")), 1_000, "late")).rejects.toThrow("boom");
    await expect(
      withDeadline(() => {
        throw new Error("sync boom");
      }, 1_000, "late"),
    ).rejects.toThrow("sync boom");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("prefixError", () => {
  it("prefixes the message and keeps the original as cause", () => {
    const cause = new TypeError("bad");
    const error = prefixError("Edge workerd", cause);
    expect(error.message).toBe("Edge workerd: bad");
    expect(error.cause).toBe(cause);
  });
  it("does not double-prefix and stringifies non-errors", () => {
    const prefixed = new Error("Edge workerd: smoke failed");
    expect(prefixError("Edge workerd", prefixed)).toBe(prefixed);
    expect(prefixError("Edge workerd", "Edge workerd: plain").message).toBe("Edge workerd: plain");
    expect(prefixError("Edge workerd", "plain").message).toBe("Edge workerd: plain");
  });
});

describe("createSandboxTimers", () => {
  it("returns numeric ids that clear interchangeably and dispose pending timers", () => {
    vi.useFakeTimers();
    const timers = createSandboxTimers();
    const calls: string[] = [];
    const timeout = timers.setTimeout(() => calls.push("timeout"), 10);
    const interval = timers.setInterval(() => calls.push("interval"), 10);
    const cleared = timers.setTimeout(() => calls.push("cleared"), 10);
    expect([typeof timeout, typeof interval]).toEqual(["number", "number"]);
    expect(new Set([timeout, interval, cleared]).size).toBe(3);
    timers.clearInterval(cleared);
    vi.advanceTimersByTime(25);
    expect(calls).toEqual(["timeout", "interval", "interval"]);
    timers.clearTimeout(interval);
    vi.advanceTimersByTime(20);
    expect(calls).toHaveLength(3);
    timers.setInterval(() => calls.push("leftover"), 10);
    timers.dispose();
    vi.advanceTimersByTime(50);
    expect(calls).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("forwards extra arguments and rejects string callbacks", () => {
    vi.useFakeTimers();
    const timers = createSandboxTimers();
    const seen: unknown[] = [];
    timers.setTimeout((a: unknown, b: unknown) => seen.push(a, b), 0, 1, 2);
    vi.advanceTimersByTime(0);
    expect(seen).toEqual([1, 2]);
    expect(() => timers.setTimeout("alert(1)" as unknown as () => void, 0)).toThrow(TypeError);
    expect(() => timers.clearTimeout(undefined)).not.toThrow();
  });
});

describe("createSandboxTimers onError", () => {
  it("routes a throwing callback to onError and keeps other timers running", () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const timers = createSandboxTimers({ onError: (error) => errors.push(error) });
    const calls: string[] = [];
    timers.setTimeout(() => {
      throw new Error("boom");
    }, 0);
    timers.setTimeout(() => calls.push("after"), 0);
    expect(() => vi.advanceTimersByTime(0)).not.toThrow();
    expect(errors).toEqual([new Error("boom")]);
    expect(calls).toEqual(["after"]);
    timers.dispose();
  });
});

describe("trapHostFailures", () => {
  it("rejects failed with the first unhandled rejection or uncaught exception, then ignores the rest", async () => {
    const events = new EventEmitter();
    const trap = trapHostFailures({ target: events });
    expect(listenerCount(events)).toBe(2);
    events.emit("unhandledRejection", new Error("first"));
    events.emit("uncaughtException", new Error("second"));
    trap.fail(new Error("third"));
    await expect(trap.failed).rejects.toThrow("first");
    trap.dispose();
    expect(listenerCount(events)).toBe(0);
  });
  it("wraps non-Error failures and reports direct failures", async () => {
    const trap = trapHostFailures({ target: new EventEmitter() });
    trap.fail("plain");
    await expect(trap.failed).rejects.toThrow("non-Error failure: plain");
    trap.dispose();
  });
  it("defaults to process and removes its listeners on dispose", () => {
    const before = listenerCount(process as unknown as EventEmitter);
    const trap = trapHostFailures();
    expect(listenerCount(process as unknown as EventEmitter)).toBe(before + 2);
    trap.dispose();
    expect(listenerCount(process as unknown as EventEmitter)).toBe(before);
  });
});

describe("runEdgeWorker", () => {
  const hanging = "var __pelenWorker = { default: { fetch: () => new Promise(() => {}) } };";

  it("interrupts a synchronous infinite loop in bundle evaluation as a prefixed timeout", async () => {
    const events = new EventEmitter();
    await expect(runEdgeWorker("while (true) {}", "loop", [], { deadlineMs: 50, processEvents: events })).rejects.toThrow(
      "Edge loop: timed out",
    );
    expect(listenerCount(events)).toBe(0);
  });
  it("fails a run whose sandbox timer callback throws, with the prefix, instead of crashing the host", async () => {
    const events = new EventEmitter();
    const source = `setTimeout(() => { throw new Error("timer boom"); }, 0); ${hanging}`;
    await expect(runEdgeWorker(source, "timer", [], { deadlineMs: 5_000, processEvents: events })).rejects.toThrow(
      "Edge timer: timer boom",
    );
    expect(listenerCount(events)).toBe(0);
  });
  it("fails a run on an unhandled rejection observed while it is in flight", async () => {
    const events = new EventEmitter();
    const pending = runEdgeWorker(hanging, "reject", [], { deadlineMs: 5_000, processEvents: events });
    await vi.waitFor(() => expect(listenerCount(events)).toBe(2));
    events.emit("unhandledRejection", new Error("async boom"));
    await expect(pending).rejects.toThrow("Edge reject: async boom");
    expect(listenerCount(events)).toBe(0);
  });
  it("times out a never-settling run and reports a missing fetch export", async () => {
    const events = new EventEmitter();
    await expect(runEdgeWorker(hanging, "hang", [], { deadlineMs: 50, processEvents: events })).rejects.toThrow(
      "Edge hang: timed out",
    );
    await expect(runEdgeWorker("var x = 1;", "empty", [], { processEvents: events })).rejects.toThrow(
      "Edge empty: bundle has no default fetch export",
    );
    expect(listenerCount(events)).toBe(0);
  });
  it("removes its host listeners and prefixes the error when creating the sandbox throws", async () => {
    const events = new EventEmitter();
    const createContext = () => {
      throw new Error("Edge vm context leaks process");
    };
    await expect(runEdgeWorker(hanging, "ctx", [], { processEvents: events, createContext })).rejects.toThrow(
      "Edge ctx: Edge vm context leaks process",
    );
    expect(listenerCount(events)).toBe(0);
  });
});

describe("deno-consumer.ts", () => {
  it("imports @pelen/kit through npm: specifiers only and has no static node:* import", async () => {
    const source = await readFile("scripts/consumers/deno-consumer.ts", "utf8");
    const specifiers = [...source.matchAll(/^import\s[^;]*?\sfrom\s"([^"]+)";/gms)].map((match) => match[1] ?? "");
    expect(specifiers.filter((specifier) => specifier.includes("@pelen/kit"))).toEqual([
      "npm:@pelen/kit/ai",
      "npm:@pelen/kit/chat/fs",
      "npm:@pelen/kit/chat/server",
    ]);
    expect(specifiers.filter((specifier) => specifier.startsWith("node:"))).toEqual([]);
    expect(specifiers.length).toBeGreaterThan(2);
  });
});

describe("verifyDenoConsumer", () => {
  it("type-checks the consumer, then hides a present OPENAI_API_KEY with --deny-env and detects it with --allow-env", async () => {
    const consumerDir = await mkdtemp(join(tmpdir(), "pelen-deno-consumer-test-"));
    try {
      const calls: { command: string; args: readonly string[]; env?: NodeJS.ProcessEnv; timeoutMs?: number }[] = [];
      const runCommand = (command: string, args: readonly string[], options: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}) => {
        calls.push({ command, args, env: options.env, timeoutMs: options.timeoutMs });
        return { stdout: "" };
      };
      const runNpm = vi.fn();
      const pkg = { devDependencies: { zod: "^4.0.0", "@trpc/server": "^11.0.0", "@trpc/client": "^11.0.0" } };
      await verifyDenoConsumer(consumerDir, "/tmp/pelen-kit.tgz", pkg, { repoRoot: process.cwd(), runNpm, runCommand });

      expect(runNpm).toHaveBeenCalledTimes(1);
      await access(join(consumerDir, "import-graph.d.mts"));
      expect(calls).toHaveLength(3);
      expect([calls[0]!.command, ...calls[0]!.args]).toEqual(["deno", "check", "--no-remote", "deno-consumer.ts"]);
      expect([calls[1]!.command, ...calls[1]!.args.slice(0, DENO_BASE_FLAGS.length + 3)]).toEqual([
        "deno",
        ...DENO_BASE_FLAGS,
        "--deny-env",
        "deno-consumer.ts",
        "--mode=explicit-env",
      ]);
      const attachmentArgs = calls[1]!.args.slice(DENO_BASE_FLAGS.length + 3);
      expect(attachmentArgs).toEqual([
        expect.stringMatching(/^--attachment-dir=/),
        expect.stringMatching(/^--attachment-id=att_[0-9a-f]{32}$/),
        "--attachment-principal=deno-smoke-user",
      ]);
      const attachmentDir = attachmentArgs[0]!.slice("--attachment-dir=".length);
      await expect(access(attachmentDir)).rejects.toThrow();
      expect([calls[2]!.command, ...calls[2]!.args]).toEqual([
        "deno",
        ...DENO_BASE_FLAGS,
        "--allow-env=OPENAI_API_KEY",
        "deno-consumer.ts",
        "--mode=detected-env",
      ]);
      expect(calls.map(({ timeoutMs }) => timeoutMs)).toEqual([
        DENO_CHECK_TIMEOUT_MS,
        DENO_CONSUMER_TIMEOUT_MS,
        DENO_CONSUMER_TIMEOUT_MS,
      ]);
      // The canary key is set for every run, so only --deny-env can hide it in explicit-env mode.
      for (const { env } of calls.slice(1)) expect(env?.OPENAI_API_KEY).toBe(EXPECTED_CANARY_KEY);
    } finally {
      await rm(consumerDir, { recursive: true, force: true });
    }
  });

  it("prefers the installed tarball's dist/chat/fs/index.js when seeding the attachment fixture", async () => {
    const consumerDir = await mkdtemp(join(tmpdir(), "pelen-deno-consumer-installed-test-"));
    try {
      const installedChatFsDir = join(consumerDir, "node_modules/@pelen/kit/dist/chat/fs");
      const calls: { command: string; args: readonly string[] }[] = [];
      const runCommand = (command: string, args: readonly string[]) => {
        calls.push({ command, args });
        return { stdout: "" };
      };
      const runNpm = vi.fn();
      await mkdir(installedChatFsDir, { recursive: true });
      await writeFile(
        join(installedChatFsDir, "index.js"),
        `export function fileAttachmentStore() {
  return {
    async put() {
      return { id: "att_0123456789abcdef0123456789abcdef" };
    },
  };
}
`,
        "utf8",
      );
      const pkg = { devDependencies: { zod: "^4.0.0", "@trpc/server": "^11.0.0", "@trpc/client": "^11.0.0" } };
      await verifyDenoConsumer(consumerDir, "/tmp/pelen-kit.tgz", pkg, { repoRoot: process.cwd(), runNpm, runCommand });

      const attachmentArgs = calls[1]!.args.slice(DENO_BASE_FLAGS.length + 3);
      expect(attachmentArgs[1]).toBe("--attachment-id=att_0123456789abcdef0123456789abcdef");
    } finally {
      await rm(consumerDir, { recursive: true, force: true });
    }
  });
});

describe("CONSUMER_STOP_PACKAGES", () => {
  it("is the single list copied into every consumer", () => {
    expect(CONSUMER_STOP_PACKAGES).toBe(COPIED_STOP_PACKAGES);
    expect(CONSUMER_STOP_PACKAGES).toEqual(["openai", "zod", "@trpc/server", "@trpc/client"]);
  });
});

describe("createWebGlobalsContext", () => {
  const run = async (code: string) => {
    const sandbox = createWebGlobalsContext();
    try {
      return await vm.runInContext(code, sandbox.context);
    } finally {
      sandbox.dispose();
    }
  };

  it("hides Node-only globals and blocks string and wasm code generation", async () => {
    for (const name of NODE_ONLY_GLOBALS) expect(await run(`typeof ${name}`)).toBe("undefined");
    await expect(run(`eval("1")`)).rejects.toThrow();
    await expect(run(`new Function("return 1")`)).rejects.toThrow();
    await expect(run(`fetch("https://example.com")`)).rejects.toThrow("unexpected network fetch");
  });

  it("returns numeric timer ids without Node's unref", async () => {
    expect(await run(`typeof setTimeout(() => {}, 1_000)`)).toBe("number");
    expect(await run(`typeof setInterval(() => {}, 1_000)`)).toBe("number");
    await expect(run(`setTimeout(() => {}, 1_000).unref()`)).rejects.toThrow();
  });

  it("bridges instanceof across realms for host-made objects", async () => {
    expect(await run(`new Uint32Array(1).buffer instanceof ArrayBuffer`)).toBe(true);
    expect(await run(`(async () => (await new Response("{}").json()) instanceof Object)()`)).toBe(true);
    expect(await run(`(async () => (await new Response("[]").json()) instanceof Array)()`)).toBe(true);
    expect(await run(`new DOMException("x", "AbortError") instanceof Error`)).toBe(true);
    expect(await run(`(() => { try { new Request("nope"); } catch (error) { return error instanceof TypeError; } })()`)).toBe(true);
  });

  it("keeps ordinary instanceof semantics inside the sandbox", async () => {
    expect(await run(`new TypeError("x") instanceof RangeError`)).toBe(false);
    expect(await run(`(() => { class Boom extends Error {} return new Error("x") instanceof Boom; })()`)).toBe(false);
    expect(await run(`(() => { class Boom extends Error {} return new Boom("x") instanceof Error; })()`)).toBe(true);
    expect(await run(`Object.create(null) instanceof Object`)).toBe(false);
    expect(await run(`new DOMException("x") instanceof TypeError`)).toBe(false);
  });
});

describe("EDGE_CONDITION_SETS", () => {
  it("lists only runtime conditions (esbuild adds import/default itself)", () => {
    expect(EDGE_CONDITION_SETS).toEqual([
      ["workerd", ["workerd", "worker", "browser"]],
      ["edge-light", ["edge-light", "browser"]],
    ]);
  });
});
