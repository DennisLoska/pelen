/**
 * Reusable conformance suite for {@link ChatAttachmentStore} implementations.
 *
 * Task 1 runs it against `memoryAttachmentStore`; Task 2 runs the same suite against
 * `fileAttachmentStore` so both stores honour the identical scoping, cloning, abort,
 * deletion and ID-grammar contract.
 */

import { describe, expect, it } from "vitest";
import type {
  ChatAttachmentStore,
  ChatAttachmentUploadInput,
} from "../../../src/chat/server/attachment-store.js";
import { assertValidAttachmentPrincipal } from "../../../src/chat/server/attachment-store.js";

/** Everything a store factory must hand back to the contract suite. */
export interface AttachmentStoreHarness {
  /** Fresh store instance owned by the current test. */
  readonly store: ChatAttachmentStore;
  /** Releases any resources the store owns; always awaited after the test. */
  readonly cleanup: () => Promise<void>;
  /**
   * Clock injected into the store under test. When present, `createdAt` must equal
   * `now()`; when absent the suite only asserts a finite timestamp.
   */
  readonly now?: () => number;
}

/** Creates a fresh store for a single conformance test. */
export type AttachmentStoreFactory = () => AttachmentStoreHarness | Promise<AttachmentStoreHarness>;

/** Managed attachment ID grammar shared by every store. */
export const MANAGED_ATTACHMENT_ID_PATTERN = /^att_[0-9a-f]{32}$/;

const OWNER = "alice";
const FOREIGNER = "bob";
const UNKNOWN_ID = `att_${"0".repeat(32)}`;

/** Default upload used across the suite. */
export function contractUpload(
  name = "photo.png",
  bytes: Uint8Array = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03]),
  mimeType = "image/png",
): ChatAttachmentUploadInput {
  return { name, mimeType, bytes };
}

/** Awaits a rejection whether the implementation throws synchronously or rejects. */
async function expectRejects(run: () => Promise<unknown> | unknown): Promise<void> {
  try {
    await run();
  } catch {
    return;
  }
  throw new Error("expected the operation to reject");
}

/** Drains a store stream into one contiguous array, or returns `null` for a miss. */
export async function drainStream(
  stream: ReadableStream<Uint8Array> | null,
): Promise<Uint8Array | null> {
  if (stream === null) {
    return null;
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Resolves to `"ended"` once the stream errors or closes; `"timeout"` means it hung. */
async function drainWithin(stream: ReadableStream<Uint8Array>, timeoutMs: number): Promise<"ended" | "timeout"> {
  const reader = stream.getReader();
  const drain = (async (): Promise<"ended"> => {
    for (;;) {
      const { done } = await reader.read();
      if (done) {
        return "ended";
      }
    }
  })().catch((): "ended" => "ended");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    return await Promise.race([drain, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Registers the shared Chat Attachment Store conformance suite.
 *
 * @param name - `describe` block label, normally the factory function name.
 * @param factory - Creates a fresh store (and its cleanup) per test.
 */
export function describeAttachmentStoreContract(name: string, factory: AttachmentStoreFactory): void {
  describe(`${name} attachment store contract`, () => {
    async function withStore(
      run: (store: ChatAttachmentStore, clock: () => number) => Promise<void>,
    ): Promise<void> {
      const harness = await factory();
      try {
        await run(harness.store, harness.now ?? ((): number => Date.now()));
      } finally {
        await harness.cleanup();
      }
    }

    it("returns a managed id with exact metadata and the injected timestamp", async () => {
      await withStore(async (store, clock) => {
        const bytes = Uint8Array.from([1, 2, 3, 4, 5]);
        const before = clock();
        const stored = await store.put(OWNER, { name: "photo.png", mimeType: "image/png", bytes });
        const after = clock();

        expect(stored.id).toMatch(MANAGED_ATTACHMENT_ID_PATTERN);
        expect(stored.name).toBe("photo.png");
        expect(stored.mimeType).toBe("image/png");
        expect(stored.size).toBe(bytes.byteLength);
        expect(stored.createdAt).toBeGreaterThanOrEqual(before);
        expect(stored.createdAt).toBeLessThanOrEqual(after);

        expect(await store.stat(OWNER, stored.id)).toEqual(stored);
      });
    });

    it("isolates stored bytes and metadata from caller mutation", async () => {
      await withStore(async (store) => {
        const input = Uint8Array.from([10, 20, 30, 40]);
        const stored = await store.put(OWNER, { name: "photo.png", mimeType: "image/png", bytes: input });
        input.fill(0xff);

        try {
          (stored as { name: string }).name = "mutated.html";
        } catch {
          // Frozen metadata is an acceptable (stricter) implementation.
        }

        const stat = await store.stat(OWNER, stored.id);
        expect(stat?.name).toBe("photo.png");
        expect(stat?.mimeType).toBe("image/png");
        expect(stat?.size).toBe(4);

        const first = await drainStream(await store.read(OWNER, stored.id));
        expect(first).toEqual(Uint8Array.from([10, 20, 30, 40]));
        first!.fill(0);

        const second = await drainStream(await store.read(OWNER, stored.id));
        expect(second).toEqual(Uint8Array.from([10, 20, 30, 40]));
      });
    });

    it("serves independent read streams that can be consumed concurrently", async () => {
      await withStore(async (store) => {
        const bytes = Uint8Array.from({ length: 5_000 }, (_, index) => index & 0xff);
        const stored = await store.put(OWNER, { name: "clip.mp4", mimeType: "video/mp4", bytes });

        const [left, right] = await Promise.all([store.read(OWNER, stored.id), store.read(OWNER, stored.id)]);
        expect(left).not.toBeNull();
        expect(right).not.toBeNull();
        expect(left).not.toBe(right);

        const [leftBytes, rightBytes] = await Promise.all([drainStream(left), drainStream(right)]);
        expect(leftBytes).toEqual(bytes);
        expect(rightBytes).toEqual(bytes);
      });
    });

    it("scopes stat, read and delete to the owning principal", async () => {
      await withStore(async (store) => {
        const stored = await store.put(OWNER, contractUpload());

        expect(await store.stat(FOREIGNER, stored.id)).toBeNull();
        expect(await store.read(FOREIGNER, stored.id)).toBeNull();
        expect(await store.delete(FOREIGNER, stored.id)).toBe(false);

        expect(await store.stat(OWNER, stored.id)).not.toBeNull();
        expect(await drainStream(await store.read(OWNER, stored.id))).toEqual(
          Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03]),
        );
      });
    });

    it("rejects empty, whitespace-only, oversized and unpaired-surrogate principals", async () => {
      const invalid = ["", " ", " \t\n ", "a".repeat(513), "é".repeat(257), "\uD800", "a\uDC00", "x\uD800y"];

      for (const principal of invalid) {
        expect(() => assertValidAttachmentPrincipal(principal)).toThrow();
      }

      await withStore(async (store) => {
        for (const principal of invalid) {
          await expectRejects(() => store.put(principal, contractUpload()));
        }
      });
    });

    it("accepts the 512-byte principal boundary and never trims or case-folds", async () => {
      expect(() => assertValidAttachmentPrincipal("é".repeat(256))).not.toThrow();
      expect(() => assertValidAttachmentPrincipal(" user ")).not.toThrow();
      expect(() => assertValidAttachmentPrincipal("Alice")).not.toThrow();

      await withStore(async (store) => {
        const upper = await store.put("Alice", contractUpload("upper.png"));
        const lower = await store.put("alice", contractUpload("lower.png"));
        const spaced = await store.put(" user ", contractUpload("spaced.png"));
        const plain = await store.put("user", contractUpload("plain.png"));

        expect(await store.stat("alice", upper.id)).toBeNull();
        expect(await store.stat("Alice", lower.id)).toBeNull();
        expect(await store.stat("user", spaced.id)).toBeNull();
        expect(await store.stat(" user ", plain.id)).toBeNull();

        expect((await store.stat("Alice", upper.id))?.name).toBe("upper.png");
        expect((await store.stat("alice", lower.id))?.name).toBe("lower.png");
        expect((await store.stat(" user ", spaced.id))?.name).toBe("spaced.png");
        expect((await store.stat("user", plain.id))?.name).toBe("plain.png");
      });
    });

    it("treats malformed and unknown ids as misses without touching stored data", async () => {
      await withStore(async (store) => {
        const stored = await store.put(OWNER, contractUpload());
        const bytes = await drainStream(await store.read(OWNER, stored.id));

        const rejectedIds = [
          "../etc/passwd",
          "att_short",
          "",
          `ATT_${"0".repeat(32)}`,
          `att_${"A".repeat(32)}`,
          `att_${"0".repeat(31)}`,
          `att_${"0".repeat(33)}`,
          `att_${"0".repeat(32)}0`,
        ];
        for (const id of rejectedIds) {
          expect(await store.stat(OWNER, id)).toBeNull();
          expect(await store.read(OWNER, id)).toBeNull();
          expect(await store.delete(OWNER, id)).toBe(false);
        }

        expect(await store.stat(OWNER, UNKNOWN_ID)).toBeNull();
        expect(await store.read(OWNER, UNKNOWN_ID)).toBeNull();
        expect(await store.delete(OWNER, UNKNOWN_ID)).toBe(false);

        expect(await store.stat(OWNER, stored.id)).not.toBeNull();
        expect(await drainStream(await store.read(OWNER, stored.id))).toEqual(bytes);
      });
    });

    it("rejects pre-aborted signals without mutating the store", async () => {
      await withStore(async (store) => {
        const controller = new AbortController();
        controller.abort();

        await expectRejects(() =>
          store.put(OWNER, contractUpload(), controller.signal),
        );

        const stored = await store.put(OWNER, contractUpload());
        expect(await store.stat(OWNER, stored.id)).not.toBeNull();
        await expectRejects(() => store.read(OWNER, stored.id, controller.signal));
      });
    });

    it("terminates an active read stream when aborted", async () => {
      await withStore(async (store) => {
        const stored = await store.put(OWNER, contractUpload());
        const controller = new AbortController();

        const stream = await store.read(OWNER, stored.id, controller.signal);
        expect(stream).not.toBeNull();
        controller.abort();

        expect(await drainWithin(stream!, 1_000)).toBe("ended");
      });
    });

    it("deletes exactly once and reports misses afterwards", async () => {
      await withStore(async (store) => {
        const stored = await store.put(OWNER, contractUpload());

        expect(await store.delete(OWNER, stored.id)).toBe(true);
        expect(await store.delete(OWNER, stored.id)).toBe(false);
        expect(await store.stat(OWNER, stored.id)).toBeNull();
        expect(await store.read(OWNER, stored.id)).toBeNull();
      });
    });
  });
}
