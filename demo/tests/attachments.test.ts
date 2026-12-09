import type { ChatEvent } from "@pelen/kit/chat";
import { createPelenClient, trpcAiSettingsClient, trpcChatTransport } from "@pelen/kit/rpc";
import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAttachments } from "../client/attachments.js";
import { createApp, type DemoPelenRouter } from "../server/app.js";

describe("createAttachments blob URL lifecycle", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retains sent blob URLs across commit until session delete or unmount, while revoking unsent removals", () => {
    let seq = 0;
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:http://localhost/item-${++seq}`);
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    createRoot(dispose => {
      const files = createAttachments();
      const imageA = new File(["img-a"], "diagram.png", { type: "image/png" });
      const imageB = new File(["img-b"], "discard.png", { type: "image/png" });
      const audioC = new File(["aud-c"], "voice.webm", { type: "audio/webm" });

      files.add([imageA, imageB, audioC]);
      expect(createObjectURL).toHaveBeenCalledTimes(3);

      // Removing an unsent draft revokes its blob URL immediately.
      const draftB = files.attachments()[1]!;
      files.remove(draftB.id);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/item-2");

      // toRefs retains url for image and audio attachments.
      const refs = files.toRefs();
      expect(refs).toHaveLength(2);
      expect(refs[0]?.url).toBe("blob:http://localhost/item-1");
      expect(refs[1]?.url).toBe("blob:http://localhost/item-3");

      // Committing to a session clears draft strip WITHOUT revoking blob URLs.
      files.commit("sess-alpha");
      expect(files.attachments()).toHaveLength(0);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);

      // Add another image and bind to a second session via detach + bindSession.
      files.add([new File(["img-d"], "keep.png", { type: "image/png" })]);
      files.detach();
      files.bindSession("sess-beta");
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);

      // Deleting sess-alpha revokes only sess-alpha's retained blob URLs.
      files.revokeSession("sess-alpha");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/item-1");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/item-3");
      expect(revokeObjectURL).toHaveBeenCalledTimes(3);

      // Unmounting revokes remaining retained blob URLs from sess-beta.
      dispose();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/item-4");
      expect(revokeObjectURL).toHaveBeenCalledTimes(4);
    });
  });

  it("revokePending() revokes only pending (unbound) blob URLs and leaves bound sessions untouched", () => {
    let seq = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:http://localhost/pending-${++seq}`);
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    createRoot(dispose => {
      const files = createAttachments();

      // 1. Bind an image to an existing session.
      files.add([new File(["bound"], "bound.png", { type: "image/png" })]);
      files.commit("sess-bound");

      // 2. Commit an image and audio without a session id (pending/unbound).
      files.add([
        new File(["pending-img"], "pending.png", { type: "image/png" }),
        new File(["pending-audio"], "pending.webm", { type: "audio/webm" }),
      ]);
      files.commit(undefined);

      // 3. Keep an unsent draft attachment in the composer strip.
      files.add([new File(["draft"], "draft.png", { type: "image/png" })]);

      expect(revokeObjectURL).not.toHaveBeenCalled();

      // Revoking pending URLs must revoke ONLY pending-2 and pending-3.
      files.revokePending();
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/pending-2");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/pending-3");
      expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:http://localhost/pending-1");
      expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:http://localhost/pending-4");

      // Subsequent bindSession must not attach already-revoked pending URLs to another session.
      files.bindSession("sess-other");
      files.revokeSession("sess-other");
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);

      // Bound session remains intact and revokes cleanly on revokeSession.
      files.revokeSession("sess-bound");
      expect(revokeObjectURL).toHaveBeenCalledTimes(3);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/pending-1");

      // Unsent draft remains in strip until dispose.
      expect(files.attachments()).toHaveLength(1);
      dispose();
      expect(revokeObjectURL).toHaveBeenCalledTimes(4);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/pending-4");
    });
  });
});

describe("demo tRPC client streaming, usage ledger, and demo assets", () => {
  it("streams chat events over trpcChatTransport, records usage in aiSettings, and serves safe demo assets", async () => {
    const app = createApp({});
    const client = createPelenClient<DemoPelenRouter>({
      url: "http://localhost/api/trpc",
      fetch: (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        return Promise.resolve(app.request(req));
      },
    });

    const transport = trpcChatTransport(client);
    const events: ChatEvent[] = [];
    for await (const event of transport(
      { message: { content: "Generate a demo asset and TypeScript snippet" } },
      new AbortController().signal,
    )) {
      events.push(event);
    }

    expect(events.some(e => e.type === "session")).toBe(true);
    expect(events.some(e => e.type === "tool_call" && e.activityLabel === "Generating demo asset")).toBe(true);
    expect(events.some(e => e.type === "media" && e.media.url === "/api/demo-assets/pelen-preview.svg")).toBe(true);
    expect(events.some(e => e.type === "done")).toBe(true);

    const deltaText = events
      .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
      .map(e => e.text)
      .join("");
    expect(deltaText).toContain("```ts");
    expect(deltaText).not.toContain("<think>");

    const settings = await trpcAiSettingsClient(client).get();
    const mockProvider = settings.providers.find(p => p.id === "mock");
    expect(mockProvider?.usage?.requests).toBeGreaterThanOrEqual(2);

    const svgRes = await app.request("/api/demo-assets/pelen-preview.svg");
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(svgRes.headers.get("content-security-policy")).toContain("sandbox");

    const wavRes = await app.request("/api/demo-assets/ambient-chime.wav");
    expect(wavRes.status).toBe(200);
    expect(wavRes.headers.get("content-type")).toBe("audio/wav");

    const missingRes = await app.request("/api/demo-assets/nonexistent.svg");
    expect(missingRes.status).toBe(404);
  });
});
