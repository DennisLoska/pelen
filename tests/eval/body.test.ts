import { describe, expect, it } from "vitest";
import { readTextCapped, utf8ByteLength } from "../../src/eval/server/body.js";

const overflow = (): Error => new Error("too large");
const streamOf = (chunks: Uint8Array[]): ReadableStream<Uint8Array> =>
  new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } });

describe("utf8ByteLength", () => {
  it("matches TextEncoder for ASCII, multi-byte, astral and lone surrogates", () => {
    for (const sample of ["", "abc", "é", "€", "😀", "a😀é€", "\ud800", "x\udc00y"]) {
      expect(utf8ByteLength(sample), JSON.stringify(sample)).toBe(new TextEncoder().encode(sample).byteLength);
    }
  });
});

describe("readTextCapped", () => {
  it("decodes multi-byte characters split across chunks", async () => {
    const bytes = new TextEncoder().encode("héllo 😀");
    const response = new Response(streamOf([bytes.slice(0, 2), bytes.slice(2, 8), bytes.slice(8)]));
    await expect(readTextCapped(response, 64, overflow)).resolves.toBe("héllo 😀");
  });

  it("accepts a body exactly at the cap and rejects cap + 1", async () => {
    const atCap = "é".repeat(5);
    await expect(readTextCapped(new Request("http://x/", { method: "POST", body: atCap }), 10, overflow)).resolves.toBe(atCap);
    await expect(readTextCapped(new Request("http://x/", { method: "POST", body: `${atCap}a` }), 10, overflow)).rejects.toThrow("too large");
  });

  it("rejects a declared content-length above the cap and cancels the body", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(1)); }, cancel() { cancelled = true; } });
    await expect(readTextCapped(new Response(body, { headers: { "content-length": "11" } }), 10, overflow)).rejects.toThrow("too large");
    expect(cancelled).toBe(true);
  });

  it("stops reading as soon as the running total exceeds the cap", async () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({ pull(controller) { pulls += 1; controller.enqueue(new Uint8Array(4)); } });
    await expect(readTextCapped(new Response(body), 10, overflow)).rejects.toThrow("too large");
    expect(pulls).toBeLessThanOrEqual(4);
  });

  it("cancels and unlocks the stream when the running total overflows", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(4)); },
      cancel() { cancelled = true; },
    });
    const request = new Request("http://x/", { method: "POST", body, duplex: "half" } as RequestInit);
    await expect(readTextCapped(request, 10, overflow)).rejects.toThrow("too large");
    expect(cancelled).toBe(true);
    expect(request.body?.locked).toBe(false);
  });

  it("falls back to text() for body-less sources and caps by UTF-8 bytes", async () => {
    const fake = { headers: new Headers(), body: null, text: async () => "éé" } as unknown as Response;
    await expect(readTextCapped(fake, 4, overflow)).resolves.toBe("éé");
    await expect(readTextCapped(fake, 3, overflow)).rejects.toThrow("too large");
  });

  it("preserves a leading BOM like Buffer#toString did", async () => {
    await expect(readTextCapped(new Response(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])), 10, overflow)).resolves.toBe("\uFEFFa");
  });
});
