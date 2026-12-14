import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  DEFAULT_ATTACHMENT_ACCEPT,
  DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_HYDRATION_ATTACHMENTS,
  DEFAULT_MAX_HYDRATION_BYTES,
  DEFAULT_MAX_MESSAGE_BYTES,
  isAllowedAttachmentMimeType,
  isManagedAttachmentId,
  isValidAttachmentFilename,
  normalizeAttachmentMimeType,
} from "../../../src/chat/attachment-policy.js";
import { encodeAttachmentBase64, readAttachmentBytes } from "../../../src/chat/server/attachment-bytes.js";
import type { ChatAttachmentUploadInput } from "../../../src/chat/server/attachment-store.js";
import {
  ChatAttachmentCapacityError,
  generateAttachmentId,
} from "../../../src/chat/server/attachment-store.js";
import {
  validateAttachmentSignature,
  validateStoredAttachmentMetadata,
} from "../../../src/chat/server/attachment-validation.js";
import * as chatServerExports from "../../../src/chat/server/index.js";
import { memoryAttachmentStore } from "../../../src/chat/server/stores/memory-attachments.js";
import {
  INVALID_ATTACHMENT_FIXTURES,
  VALID_ATTACHMENT_FIXTURES,
  VALID_ATTACHMENT_VARIANTS,
  fixtureBytes,
  validAttachmentFixture,
} from "./attachment-fixtures.js";
import {
  MANAGED_ATTACHMENT_ID_PATTERN,
  describeAttachmentStoreContract,
  drainStream,
} from "./attachment-store-contract.js";

const CLOCK = (): number => 1_700_000_000_000;

describeAttachmentStoreContract("memoryAttachmentStore", () => ({
  store: memoryAttachmentStore({ now: CLOCK }),
  cleanup: async (): Promise<void> => {
    /* Nothing to release for the in-memory store. */
  },
  now: CLOCK,
}));

function uploadOf(size: number, name = "blob.png"): ChatAttachmentUploadInput {
  return { name, mimeType: "image/png", bytes: new Uint8Array(size) };
}

async function captureError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the operation to reject");
}

describe("memoryAttachmentStore capacity", () => {
  it("enforces maxBytes globally across principals and preserves existing data", async () => {
    const store = memoryAttachmentStore({ maxBytes: 8 });
    const first = await store.put("alice", uploadOf(6, "alice.png"));

    const error = await captureError(() => store.put("bob", uploadOf(3, "bob.png")));
    expect(error).toBeInstanceOf(ChatAttachmentCapacityError);
    expect((error as ChatAttachmentCapacityError).code).toBe("capacity_exceeded");
    expect(error).toBeInstanceOf(Error);

    const stat = await store.stat("alice", first.id);
    expect(stat?.size).toBe(6);
    expect(await drainStream(await store.read("alice", first.id))).toHaveLength(6);

    expect(await store.delete("alice", first.id)).toBe(true);
    const second = await store.put("bob", uploadOf(6, "bob.png"));
    expect(await store.stat("bob", second.id)).not.toBeNull();
  });

  it("enforces maxEntries globally across principals and reclaims capacity on delete", async () => {
    const store = memoryAttachmentStore({ maxEntries: 2 });
    const first = await store.put("alice", uploadOf(4, "alice.png"));
    const second = await store.put("bob", uploadOf(4, "bob.png"));

    const error = await captureError(() => store.put("carol", uploadOf(4, "carol.png")));
    expect(error).toBeInstanceOf(ChatAttachmentCapacityError);
    expect((error as ChatAttachmentCapacityError).code).toBe("capacity_exceeded");

    expect(await store.stat("alice", first.id)).not.toBeNull();
    expect(await store.stat("bob", second.id)).not.toBeNull();

    expect(await store.delete("alice", first.id)).toBe(true);
    const third = await store.put("carol", uploadOf(4, "carol.png"));
    expect(await store.stat("carol", third.id)).not.toBeNull();
    expect(await store.stat("alice", first.id)).toBeNull();
  });

  it("accepts the default capacity options", async () => {
    const store = memoryAttachmentStore();
    const stored = await store.put("alice", uploadOf(16));
    expect(await store.stat("alice", stored.id)).toEqual(stored);
  });

  const invalidCapacities: readonly number[] = [
    0,
    -1,
    -1_024,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ];

  it("rejects invalid maxBytes options with RangeError", () => {
    for (const value of invalidCapacities) {
      expect(() => memoryAttachmentStore({ maxBytes: value }), `maxBytes ${String(value)}`).toThrow(RangeError);
    }
  });

  it("rejects invalid maxEntries options with RangeError", () => {
    for (const value of invalidCapacities) {
      expect(() => memoryAttachmentStore({ maxEntries: value }), `maxEntries ${String(value)}`).toThrow(RangeError);
    }
  });

  it("copies Node Buffer inputs independently and isolates read chunks from caller mutation", async () => {
    const store = memoryAttachmentStore({ now: CLOCK });
    const backing = Buffer.alloc(20_000);
    for (let index = 0; index < backing.byteLength; index += 1) {
      backing[index] = (index * 31 + 7) & 0xff;
    }
    const callerBuffer = backing.subarray(16, 16 + 18_000);
    const expected = Uint8Array.from(callerBuffer);

    const stored = await store.put("alice", {
      name: "buffer.png",
      mimeType: "image/png",
      bytes: callerBuffer,
    });

    // Mutate the caller's Buffer after put(); stored bytes must remain untouched.
    callerBuffer.fill(0xff);
    backing.fill(0xee);

    const firstStream = await store.read("alice", stored.id);
    expect(firstStream).not.toBeNull();
    const firstReader = firstStream!.getReader();
    const collectedChunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await firstReader.read();
      if (done) {
        break;
      }
      collectedChunks.push(Uint8Array.from(value));
      // Mutate every returned chunk in place to ensure no aliasing with stored bytes.
      value.fill(0x00);
    }
    expect(collectedChunks.length).toBeGreaterThan(1);
    expect(Buffer.concat(collectedChunks)).toEqual(Buffer.from(expected));

    // A subsequent read must still return the exact original payload.
    expect(await drainStream(await store.read("alice", stored.id))).toEqual(expected);
  });
});

describe("attachment policy", () => {
  it("exports the frozen ten-entry MIME allowlist and its accept string", () => {
    expect(ALLOWED_ATTACHMENT_MIME_TYPES).toEqual([
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
      "audio/mpeg",
      "audio/wav",
      "audio/ogg",
      "audio/webm",
      "video/mp4",
      "video/webm",
    ]);
    expect(Object.isFrozen(ALLOWED_ATTACHMENT_MIME_TYPES)).toBe(true);
    expect(DEFAULT_ATTACHMENT_ACCEPT).toBe(ALLOWED_ATTACHMENT_MIME_TYPES.join(","));
  });

  it("exports the documented default limits", () => {
    expect(DEFAULT_MAX_FILE_BYTES).toBe(10_485_760);
    expect(DEFAULT_MAX_ATTACHMENTS_PER_MESSAGE).toBe(4);
    expect(DEFAULT_MAX_MESSAGE_BYTES).toBe(20_971_520);
    expect(DEFAULT_MAX_HYDRATION_BYTES).toBe(33_554_432);
    expect(DEFAULT_MAX_HYDRATION_ATTACHMENTS).toBe(16);
  });

  it("normalizes MIME types to lowercase without padding", () => {
    expect(normalizeAttachmentMimeType("image/png")).toBe("image/png");
    expect(normalizeAttachmentMimeType("IMAGE/PNG")).toBe("image/png");
    expect(normalizeAttachmentMimeType(" Image/WebP ")).toBe("image/webp");
    expect(normalizeAttachmentMimeType("")).toBeNull();
    expect(normalizeAttachmentMimeType("   ")).toBeNull();
  });

  it("gates MIME types against the default and a custom allowlist", () => {
    for (const mimeType of ALLOWED_ATTACHMENT_MIME_TYPES) {
      expect(isAllowedAttachmentMimeType(mimeType), mimeType).toBe(true);
    }
    expect(isAllowedAttachmentMimeType("text/html")).toBe(false);
    expect(isAllowedAttachmentMimeType("image/svg+xml")).toBe(false);
    expect(isAllowedAttachmentMimeType("application/octet-stream")).toBe(false);

    expect(isAllowedAttachmentMimeType("image/png", ["image/png"])).toBe(true);
    expect(isAllowedAttachmentMimeType("image/jpeg", ["image/png"])).toBe(false);
    expect(isAllowedAttachmentMimeType("image/png", [])).toBe(false);
  });

  const invalidFilenames: readonly (readonly [string, string])[] = [
    ["empty", ""],
    ["nul", "\u0000"],
    ["embedded nul", "a\u0000b"],
    ["newline", "a\nb"],
    ["carriage return", "a\rb"],
    ["delete control", "a\u007fb"],
    ["forward slash", "dir/file.png"],
    ["backslash", "dir\\file.png"],
    ["dot", "."],
    ["dot dot", ".."],
    ["256 ascii bytes", "a".repeat(256)],
    ["256 multibyte bytes", "é".repeat(128)],
  ];

  it("rejects empty, control-character, separator and oversized filenames", () => {
    for (const [label, name] of invalidFilenames) {
      expect(isValidAttachmentFilename(name), label).toBe(false);
    }
  });

  const validFilenames: readonly (readonly [string, string])[] = [
    ["ascii", "photo.png"],
    ["ascii with spaces and parentheses", "my file (1).png"],
    ["accented", "café.jpg"],
    ["multibyte", "日本語 の 写真.png"],
    ["255 ascii bytes", "a".repeat(255)],
    ["254 multibyte bytes", "é".repeat(127)],
  ];

  it("accepts valid ASCII and multibyte filenames up to 255 bytes", () => {
    for (const [label, name] of validFilenames) {
      expect(isValidAttachmentFilename(name), label).toBe(true);
    }
  });
});

describe("managed attachment ids", () => {
  it("mints 128-bit random ids in the managed grammar", () => {
    const ids = new Set<string>();
    for (let index = 0; index < 200; index += 1) {
      const id = generateAttachmentId();
      expect(id).toMatch(MANAGED_ATTACHMENT_ID_PATTERN);
      expect(isManagedAttachmentId(id)).toBe(true);
      ids.add(id);
    }
    expect(ids.size).toBe(200);
  });

  it("accepts only lowercase 32-hex-digit ids with the att_ prefix", () => {
    expect(isManagedAttachmentId(`att_${"0123456789abcdef".repeat(2)}`)).toBe(true);

    const invalid = [
      "../etc/passwd",
      "att_short",
      "",
      `ATT_${"0".repeat(32)}`,
      `att_${"A".repeat(32)}`,
      `att_${"0".repeat(31)}`,
      `att_${"0".repeat(33)}`,
      ` att_${"0".repeat(32)}`,
      `att_${"0".repeat(32)} `,
      `att-${"0".repeat(32)}`,
    ];
    for (const id of invalid) {
      expect(isManagedAttachmentId(id), id).toBe(false);
    }
  });
});

describe("validateAttachmentSignature", () => {
  it("accepts a valid fixture for every allowed MIME type", () => {
    expect(ALLOWED_ATTACHMENT_MIME_TYPES).toHaveLength(10);
    for (const mimeType of ALLOWED_ATTACHMENT_MIME_TYPES) {
      const fixture = validAttachmentFixture(mimeType);
      expect(validateAttachmentSignature(mimeType, fixture.bytes), fixture.label).toBe(true);
    }
    expect(VALID_ATTACHMENT_FIXTURES.map((fixture) => fixture.mimeType)).toEqual([
      ...ALLOWED_ATTACHMENT_MIME_TYPES,
    ]);
  });

  it("accepts valid container variants", () => {
    for (const fixture of VALID_ATTACHMENT_VARIANTS) {
      expect(validateAttachmentSignature(fixture.mimeType, fixture.bytes), fixture.label).toBe(true);
    }
  });

  it("rejects spoofed, truncated, mismatched and corrupt containers", () => {
    for (const fixture of INVALID_ATTACHMENT_FIXTURES) {
      expect(validateAttachmentSignature(fixture.mimeType, fixture.bytes), fixture.label).toBe(false);
    }
  });

  it("rejects empty bodies for every allowed MIME type", () => {
    for (const mimeType of ALLOWED_ATTACHMENT_MIME_TYPES) {
      expect(validateAttachmentSignature(mimeType, new Uint8Array(0)), mimeType).toBe(false);
    }
  });

  it("rejects MIME types outside the allowlist", () => {
    expect(validateAttachmentSignature("text/html", validAttachmentFixture("image/png").bytes)).toBe(false);
    expect(validateAttachmentSignature("image/svg+xml", fixtureBytes("<svg></svg>"))).toBe(false);
    expect(validateAttachmentSignature("application/pdf", validAttachmentFixture("video/mp4").bytes)).toBe(false);
  });
});

function chunkedStream(
  chunks: readonly Uint8Array[],
  onCancel?: (reason: unknown) => void,
): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index]!);
        index += 1;
        return;
      }
      controller.close();
    },
    cancel(reason) {
      onCancel?.(reason);
    },
  });
}

function pseudoRandomBytes(length: number, seed = 0x12345678): Uint8Array {
  const out = new Uint8Array(length);
  let state = seed >>> 0;
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    out[index] = state >>> 24;
  }
  return out;
}

describe("readAttachmentBytes", () => {
  it("concatenates a multi-chunk stream into exact bytes", async () => {
    const chunks = [fixtureBytes("hello "), fixtureBytes("world"), fixtureBytes("!")];
    const bytes = await readAttachmentBytes(chunkedStream(chunks), 64);
    expect(bytes).toEqual(fixtureBytes("hello world!"));
  });

  it("reads a large multi-chunk stream and allows exactly maxBytes", async () => {
    const source = pseudoRandomBytes(70_000);
    const chunks: Uint8Array[] = [];
    for (let offset = 0; offset < source.byteLength; offset += 1_000) {
      chunks.push(source.slice(offset, offset + 1_000));
    }
    expect(await readAttachmentBytes(chunkedStream(chunks), 70_000)).toEqual(source);

    const exact = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await readAttachmentBytes(chunkedStream([exact]), 8)).toEqual(exact);
  });

  it("returns an empty array for an empty stream", async () => {
    const bytes = await readAttachmentBytes(chunkedStream([]), 1_024);
    expect(bytes).toHaveLength(0);
  });

  it("accepts a matching expectedBytes", async () => {
    const bytes = await readAttachmentBytes(chunkedStream([fixtureBytes("abcd")]), 1_024, undefined, 4);
    expect(bytes).toEqual(fixtureBytes("abcd"));
  });

  it("rejects and cancels when bytes exceed maxBytes", async () => {
    let cancelled = false;
    const stream = chunkedStream(
      [fixtureBytes("aaaa"), fixtureBytes("bbbb"), fixtureBytes("cccc")],
      () => {
        cancelled = true;
      },
    );

    await expect(readAttachmentBytes(stream, 6)).rejects.toThrow();
    expect(cancelled).toBe(true);
  });

  it("rejects and cancels when the stream is longer than expectedBytes", async () => {
    let cancelled = false;
    const stream = chunkedStream(
      [fixtureBytes("aaa"), fixtureBytes("bbb"), fixtureBytes("ccc")],
      () => {
        cancelled = true;
      },
    );

    await expect(readAttachmentBytes(stream, 1_024, undefined, 4)).rejects.toThrow();
    expect(cancelled).toBe(true);
  });

  it("rejects when the stream is shorter than expectedBytes", async () => {
    const stream = chunkedStream([fixtureBytes("aa")]);
    await expect(readAttachmentBytes(stream, 1_024, undefined, 4)).rejects.toThrow();
  });

  it("rejects a pre-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(readAttachmentBytes(chunkedStream([fixtureBytes("aa")]), 1_024, controller.signal)).rejects.toThrow();
  });

  it("rejects and cancels when the signal aborts mid-read", async () => {
    const controller = new AbortController();
    let cancelled = false;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(inner) {
        pulls += 1;
        if (pulls === 1) {
          inner.enqueue(fixtureBytes("aa"));
          controller.abort();
          return;
        }
        inner.enqueue(fixtureBytes("bb"));
      },
      cancel() {
        cancelled = true;
      },
    });

    await expect(readAttachmentBytes(stream, 1_024, controller.signal)).rejects.toThrow();
    expect(cancelled).toBe(true);
  });

  it("handles thousands of empty and 1-byte slab views without retaining slabs or racing per chunk", async () => {
    const emptyCount = 4_000;
    const dataCount = 2_000;
    const expected = new Uint8Array(dataCount);
    const chunks: Uint8Array[] = [];

    for (let index = 0; index < dataCount; index += 1) {
      chunks.push(new Uint8Array(0));
      chunks.push(new Uint8Array(0));
      const byte = (index * 17 + 3) & 0xff;
      expected[index] = byte;
      // 1-byte view into a large parent ArrayBuffer slab.
      const slab = new Uint8Array(new ArrayBuffer(65_536), 4_096, 1);
      slab[0] = byte;
      chunks.push(slab);
    }
    expect(chunks.length).toBe(emptyCount + dataCount);

    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, "addEventListener");
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
    const raceSpy = vi.spyOn(Promise, "race");

    try {
      const result = await readAttachmentBytes(chunkedStream(chunks), dataCount, controller.signal);

      expect(result).toEqual(expected);
      expect(result.byteOffset).toBe(0);
      expect(result.buffer.byteLength).toBe(result.byteLength);
      expect(raceSpy).not.toHaveBeenCalled();

      const abortAdds = addSpy.mock.calls.filter(([type]) => type === "abort");
      const abortRemoves = removeSpy.mock.calls.filter(([type]) => type === "abort");
      expect(abortAdds).toHaveLength(1);
      expect(abortRemoves).toHaveLength(1);
      expect(abortRemoves[0]![1]).toBe(abortAdds[0]![1]);
    } finally {
      raceSpy.mockRestore();
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it("returns an exact-sized independently owned buffer for a single slab view", async () => {
    const parent = new ArrayBuffer(65_536);
    const view = new Uint8Array(parent, 128, 4);
    view.set([10, 20, 30, 40]);

    const result = await readAttachmentBytes(chunkedStream([view]), 16_384);
    view.fill(0xff);

    expect(result).toEqual(Uint8Array.from([10, 20, 30, 40]));
    expect(result.byteOffset).toBe(0);
    expect(result.buffer.byteLength).toBe(4);
  });

  async function settleWithin<T>(promise: Promise<T>, timeoutMs = 250): Promise<
    { status: "resolved"; value: T } | { status: "rejected"; reason: unknown } | { status: "timeout" }
  > {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise.then(
          (value) => ({ status: "resolved" as const, value }),
          (reason: unknown) => ({ status: "rejected" as const, reason }),
        ),
        new Promise<{ status: "timeout" }>((resolve) => {
          timer = setTimeout(() => resolve({ status: "timeout" }), timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  it("rejects promptly on overflow even when stream cancel() never settles", async () => {
    let cancelled = false;
    let index = 0;
    const chunks = [fixtureBytes("aaaa"), fixtureBytes("bbbb")];
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < chunks.length) {
          controller.enqueue(chunks[index]!);
          index += 1;
          return;
        }
        controller.close();
      },
      cancel() {
        cancelled = true;
        return new Promise<void>(() => {});
      },
    });

    const outcome = await settleWithin(readAttachmentBytes(stream, 6));
    expect(outcome.status).toBe("rejected");
    if (outcome.status === "rejected") {
      expect(outcome.reason).toBeInstanceOf(RangeError);
    }
    expect(cancelled).toBe(true);
  });

  it("rejects promptly on expectedBytes overflow even when stream cancel() never settles", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(fixtureBytes("aaaa"));
      },
      cancel() {
        cancelled = true;
        return new Promise<void>(() => {});
      },
    });

    const outcome = await settleWithin(readAttachmentBytes(stream, 4, undefined, 8));
    expect(outcome.status).toBe("rejected");
    if (outcome.status === "rejected") {
      expect(outcome.reason).toBeInstanceOf(RangeError);
    }
    expect(cancelled).toBe(true);
  });

  it("rejects promptly on pre-aborted and mid-stream abort even when pull() stalls and cancel() never settles", async () => {
    // Pre-aborted case
    const preController = new AbortController();
    const preReason = new Error("pre-aborted");
    preController.abort(preReason);
    let preCancelled = false;
    const preStream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise<void>(() => {});
      },
      cancel() {
        preCancelled = true;
        return new Promise<void>(() => {});
      },
    });

    const preOutcome = await settleWithin(readAttachmentBytes(preStream, 1_024, preController.signal));
    expect(preOutcome.status).toBe("rejected");
    if (preOutcome.status === "rejected") {
      expect(preOutcome.reason).toBe(preReason);
    }
    expect(preCancelled).toBe(true);

    // Mid-stream abort while pull() stalls and cancel() never resolves
    const midController = new AbortController();
    const midReason = new Error("mid-stream-abort");
    let firstChunkDelivered: () => void = () => {};
    const delivered = new Promise<void>((resolve) => {
      firstChunkDelivered = resolve;
    });
    let pulls = 0;
    let midCancelled = false;
    const midStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue(fixtureBytes("aa"));
          firstChunkDelivered();
          return;
        }
        return new Promise<void>(() => {});
      },
      cancel() {
        midCancelled = true;
        return new Promise<void>(() => {});
      },
    });

    const addSpy = vi.spyOn(midController.signal, "addEventListener");
    const removeSpy = vi.spyOn(midController.signal, "removeEventListener");
    try {
      const pending = readAttachmentBytes(midStream, 1_024, midController.signal);
      await delivered;
      midController.abort(midReason);

      const midOutcome = await settleWithin(pending);
      expect(midOutcome.status).toBe("rejected");
      if (midOutcome.status === "rejected") {
        expect(midOutcome.reason).toBe(midReason);
      }
      expect(midCancelled).toBe(true);
      expect(addSpy).toHaveBeenCalledTimes(1);
      expect(removeSpy).toHaveBeenCalledTimes(1);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});

describe("encodeAttachmentBase64", () => {
  const oracle = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

  it("matches a Buffer oracle for inputs of 0 through 7 bytes", () => {
    for (let length = 0; length <= 7; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) & 0xff);
      expect(encodeAttachmentBase64(bytes), `length ${length}`).toBe(oracle(bytes));
    }
  });

  it("matches a Buffer oracle across 3-byte boundaries and multi-chunk sizes", () => {
    for (const length of [3, 6, 9, 63, 64, 65, 65_536, 65_537, 70_000, 70_001]) {
      const bytes = pseudoRandomBytes(length, length + 7);
      expect(encodeAttachmentBase64(bytes), `length ${length}`).toBe(oracle(bytes));
    }
    const saturated = new Uint8Array(65_535).fill(0xff);
    expect(encodeAttachmentBase64(saturated)).toBe(oracle(saturated));
  });
});

describe("attachment policy and validation edge cases", () => {
  it("extracts base MIME types before parameters and rejects conflicting or malformed values", () => {
    expect(normalizeAttachmentMimeType("audio/webm; codecs=opus")).toBe("audio/webm");
    expect(normalizeAttachmentMimeType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')).toBe("video/mp4");
    expect(normalizeAttachmentMimeType("IMAGE/PNG; charset=utf-8")).toBe("image/png");

    for (const invalid of [
      "image/png, text/html",
      "image/png; text/html",
      "image/png; charset=utf-8, text/html",
      'image/png; codecs="unclosed',
      "image/png; =value",
      "image/png; name=",
      "image/png\r\nX-Test: 1",
      "image/png/extra",
      "image",
    ]) {
      expect(normalizeAttachmentMimeType(invalid), invalid).toBeNull();
    }
  });

  it("rejects lone surrogates in filenames while accepting valid surrogate pairs", () => {
    expect(isValidAttachmentFilename("\uD800.png")).toBe(false);
    expect(isValidAttachmentFilename("a\uDC00.png")).toBe(false);
    expect(isValidAttachmentFilename("x\uD800y.png")).toBe(false);
    expect(isValidAttachmentFilename("photo-😀.png")).toBe(true);
  });

  it("validates additional binary container variants and malformed edge cases", () => {
    const oggFlac = fixtureBytes(
      "OggS",
      0x00,
      0x02,
      new Uint8Array(8),
      [0x01, 0x00, 0x00, 0x00],
      [0x00, 0x00, 0x00, 0x00],
      [0x00, 0x00, 0x00, 0x00],
      0x01,
      5,
      0x7f,
      "FLAC",
    );
    const oggSpeex = fixtureBytes(
      "OggS",
      0x00,
      0x02,
      new Uint8Array(8),
      [0x01, 0x00, 0x00, 0x00],
      [0x00, 0x00, 0x00, 0x00],
      [0x00, 0x00, 0x00, 0x00],
      0x01,
      8,
      "Speex   ",
    );
    expect(validateAttachmentSignature("audio/ogg", oggFlac)).toBe(true);
    expect(validateAttachmentSignature("audio/ogg", oggSpeex)).toBe(true);

    const webpVp8 = fixtureBytes("RIFF", [16, 0, 0, 0], "WEBP", "VP8 ", [4, 0, 0, 0], [0, 0, 0, 0]);
    const webpVp8x = fixtureBytes("RIFF", [16, 0, 0, 0], "WEBP", "VP8X", [4, 0, 0, 0], [0, 0, 0, 0]);
    expect(validateAttachmentSignature("image/webp", webpVp8)).toBe(true);
    expect(validateAttachmentSignature("image/webp", webpVp8x)).toBe(true);

    const mp4CompatOnly = fixtureBytes([0, 0, 0, 24], "ftyp", "3gp4", [0, 0, 0, 0], "3gp4", "mp42");
    expect(validateAttachmentSignature("video/mp4", mp4CompatOnly)).toBe(true);

    const jpegBadMarker = fixtureBytes(0xff, 0xd8, 0xff, 0x00, 0x01);
    const jpegFillMarker = fixtureBytes(0xff, 0xd8, 0xff, 0xff, 0xe0);
    expect(validateAttachmentSignature("image/jpeg", jpegBadMarker)).toBe(false);
    expect(validateAttachmentSignature("image/jpeg", jpegFillMarker)).toBe(false);

    const mp3BadSynchsafe = fixtureBytes(
      "ID3",
      0x04,
      0x00,
      0x00,
      [0x00, 0x00, 0x00, 0x80],
      [0xff, 0xfb, 0x90, 0x64],
    );
    expect(validateAttachmentSignature("audio/mpeg", mp3BadSynchsafe)).toBe(false);
  });

  it("validates stored attachment metadata strictly", () => {
    const id = `att_${"a".repeat(32)}`;
    const valid = {
      id,
      name: "photo.png",
      mimeType: "image/png",
      size: 128,
      createdAt: 1_700_000_000_000,
    };

    expect(validateStoredAttachmentMetadata(valid)).toBe(true);
    expect(validateStoredAttachmentMetadata(valid, id)).toBe(true);
    expect(validateStoredAttachmentMetadata(valid, `att_${"b".repeat(32)}`)).toBe(false);

    for (const invalid of [
      null,
      undefined,
      [],
      "invalid",
      { ...valid, id: "../bad" },
      { ...valid, name: "dir/file.png" },
      { ...valid, mimeType: "IMAGE/PNG" },
      { ...valid, mimeType: "text/html" },
      { ...valid, size: -1 },
      { ...valid, size: 1.5 },
      { ...valid, createdAt: Number.NaN },
      { ...valid, createdAt: -1 },
    ]) {
      expect(validateStoredAttachmentMetadata(invalid)).toBe(false);
    }
  });

  it("keeps internal attachment helpers out of the public @pelen/kit/chat/server barrel", () => {
    expect(typeof chatServerExports.memoryAttachmentStore).toBe("function");
    expect(typeof chatServerExports.ChatAttachmentCapacityError).toBe("function");

    const exportedNames = new Set(Object.keys(chatServerExports));
    for (const internalName of [
      "assertValidAttachmentPrincipal",
      "generateAttachmentId",
      "validateAttachmentSignature",
      "validateStoredAttachmentMetadata",
      "readAttachmentBytes",
      "encodeAttachmentBase64",
    ]) {
      expect(exportedNames.has(internalName), internalName).toBe(false);
    }
  });
});
