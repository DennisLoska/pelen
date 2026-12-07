import { createRoot } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { createPelenChat } from "../../src/ui/chat/create-pelen-chat.js";
import { scriptedReply, scriptedTransport, messageText } from "../../src/chat/index.js";

describe("createPelenChat", () => {
  it("sends user and assistant messages and adopts the session", async () => {
    let dispose!: () => void;
    const onSession = vi.fn();
    const chat = createRoot((d) => { dispose = d; return createPelenChat({
      transport: scriptedTransport({ speed: 0, script: (req) => scriptedReply("Echo: " + req.message.content, { sessionId: "s1", messageId: "m1" }) }), onSession,
    }); });
    await chat.send("hi");
    expect(chat.messages().map(messageText)).toEqual(["hi", "Echo: hi"]);
    expect(chat.messages()[1]?.status).toBe("done");
    expect(chat.status()).toBe("idle");
    expect(chat.sessionId()).toBe("s1");
    expect(onSession).toHaveBeenCalledWith("s1");
    dispose();
  });

  it("ignores sends while streaming and stop aborts the assistant", async () => {
    let dispose!: () => void;
    let release!: () => void;
    const transport = vi.fn(async function* (_req, signal) {
      yield { type: "session" as const, sessionId: "s1", messageId: "m1" };
      await new Promise<void>((resolve) => { release = resolve; signal.addEventListener("abort", () => resolve(), { once: true }); });
      if (signal.aborted) yield { type: "aborted" as const };
    });
    const chat = createRoot((d) => { dispose = d; return createPelenChat({ transport }); });
    const first = chat.send("one");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(chat.messages().at(-1)).toMatchObject({ id: "m1", role: "assistant", status: "streaming" });
    await chat.send("two");
    expect(transport).toHaveBeenCalledTimes(1);
    chat.stop(); release(); await first;
    expect(chat.messages().at(-1)?.status).toBe("aborted");
    dispose();
  });

  it("reports errors and retries without duplicating the user message", async () => {
    let dispose!: () => void;
    const onError = vi.fn(); const requests: unknown[] = [];
    let count = 0;
    const transport = async function* (req: unknown) {
      requests.push(req); count++;
      if (count === 1) {
        yield { type: "session" as const, sessionId: "s1", messageId: "m1" };
        yield { type: "error" as const, code: "unavailable" as const, message: "down", retryable: true };
      } else {
        yield* scriptedReply("again", { sessionId: "s1", messageId: "m2" });
      }
    };
    const chat = createRoot((d) => { dispose = d; return createPelenChat({ transport, onError }); });
    await chat.send("question");
    expect(onError).toHaveBeenCalledWith({ code: "unavailable", message: "down", retryable: true });
    expect(chat.status()).toBe("error");
    expect(chat.messages().at(-1)?.id).toBe("m1");
    await chat.retry("m1");
    expect((requests[1] as { regenerate?: boolean }).regenerate).toBe(true);
    expect(chat.messages().filter((m) => m.role === "user")).toHaveLength(1);
    expect(chat.messages().at(-1)?.id).toBe("m2");
    expect(messageText(chat.messages().at(-1)!)).toBe("again");
    dispose();
  });

  it("treats retry with an unknown or historical messageId as a no-op", async () => {
    let dispose!: () => void;
    let call = 0;
    const transport = vi.fn(async function* () {
      call += 1;
      yield* scriptedReply(`reply ${call}`, { sessionId: "s1", messageId: `m${call}` });
    });
    const chat = createRoot((d) => { dispose = d; return createPelenChat({ transport }); });
    await chat.send("first");
    await chat.send("second");
    expect(transport).toHaveBeenCalledTimes(2);
    const snapshot = chat.messages().map((m) => ({ id: m.id, role: m.role, text: messageText(m) }));

    await chat.retry("unknown-id");
    expect(transport).toHaveBeenCalledTimes(2);
    expect(chat.status()).toBe("idle");
    expect(chat.messages().map((m) => ({ id: m.id, role: m.role, text: messageText(m) }))).toEqual(snapshot);

    // Earlier turn's assistant and user messages must not truncate local history out of sync with the server.
    const firstUserId = chat.messages()[0]!.id;
    await chat.retry("m1");
    await chat.retry(firstUserId);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(chat.status()).toBe("idle");
    expect(chat.messages().map((m) => ({ id: m.id, role: m.role, text: messageText(m) }))).toEqual(snapshot);
    dispose();
  });

  it("resets, loads sessions, forwards attachments, and aborts on disposal", async () => {
    let dispose!: () => void; let signalSeen: AbortSignal | undefined; let unblock!: () => void;
    const requests: unknown[] = [];
    const transport = async function* (req: unknown, signal: AbortSignal) {
      requests.push(req); signalSeen = signal;
      await new Promise<void>((resolve) => { unblock = resolve; signal.addEventListener("abort", () => resolve(), { once: true }); });
      if (signal.aborted) yield { type: "aborted" as const };
    };
    const chat = createRoot((d) => { dispose = d; return createPelenChat({ transport }); });
    const attachment = { id: "a", name: "a.txt", mimeType: "text/plain", size: 2 };
    const pending = chat.send("x", [attachment]);
    await Promise.resolve(); await Promise.resolve();
    expect((requests[0] as { message: { attachments: unknown[] } }).message.attachments).toEqual([attachment]);
    expect(chat.messages()[0]?.attachments).toEqual([attachment]);
    dispose(); unblock(); await pending;
    expect(signalSeen?.aborted).toBe(true);
    let dispose2!: () => void;
    const fresh = createRoot((d) => { dispose2 = d; return createPelenChat({ transport: scriptedTransport({ speed: 0, script: [] }) }); });
    fresh.loadSession("s2", []); expect(fresh.sessionId()).toBe("s2");
    await fresh.send("x"); fresh.reset(); expect(fresh.messages()).toEqual([]); expect(fresh.sessionId()).toBeUndefined(); dispose2();
  });
});
