/**
 * Filesystem Chat Attachment Store tests: shared conformance, restart persistence, the
 * `PELENAT1` container layout, ID-only paths, principal isolation and fail-closed
 * corruption hardening.
 *
 * Corruption policy under test: missing files and foreign principals are ordinary misses
 * (`null` / `false`), while malformed containers reject with an `Error` and are never
 * partially trusted or removed.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  truncate,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isManagedAttachmentId } from "../../../src/chat/attachment-policy.js";
import { createFileAttachmentStoreForTest } from "../../../src/chat/fs/file-attachment-store.js";
import * as chatFsExports from "../../../src/chat/fs/index.js";
import { fileAttachmentStore } from "../../../src/chat/fs/index.js";
import type {
  ChatAttachmentStore,
  ChatAttachmentUploadInput,
  StoredChatAttachment,
} from "../../../src/chat/server/attachment-store.js";
import {
  MANAGED_ATTACHMENT_ID_PATTERN,
  describeAttachmentStoreContract,
  drainStream,
} from "../server/attachment-store-contract.js";

const CLOCK = (): number => 1_700_000_000_000;
const OWNER = "alice";
const FOREIGNER = "bob";
const MAGIC = "PELENAT1";
const MAX_METADATA_BYTES = 4096;
const HEADER_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const TEXT_PAYLOAD = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function uploadOf(name = "photo.png", bytes: Uint8Array = TEXT_PAYLOAD): ChatAttachmentUploadInput {
  return { name, mimeType: "image/png", bytes };
}

/** Temp roots owned by this file; every one is removed after its test. */
const roots: string[] = [];

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "pelen-chat-fs-"));
  roots.push(root);
  return root;
}

afterEach(async (): Promise<void> => {
  vi.restoreAllMocks();
  const pending = roots.splice(0, roots.length);
  await Promise.all(pending.map((root) => rm(root, { recursive: true, force: true })));
});

interface FileStoreHarness {
  readonly store: ChatAttachmentStore;
  readonly root: string;
  readonly directory: string;
}

/** Fresh store over a not-yet-created subdirectory of a fresh temp root. */
async function freshStore(): Promise<FileStoreHarness> {
  const root = await makeRoot();
  const directory = join(root, "attachments");
  return { store: fileAttachmentStore({ directory, now: CLOCK }), root, directory };
}

describeAttachmentStoreContract("fileAttachmentStore", async () => {
  const harness = await freshStore();
  return {
    store: harness.store,
    cleanup: async (): Promise<void> => {
      await rm(harness.root, { recursive: true, force: true });
    },
    now: CLOCK,
  };
});

const sha256Hex = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

/** Deterministic managed ID derived from a readable seed so failures name their case. */
function attachmentId(seed: string): string {
  const id = `att_${sha256Hex(seed).slice(0, 32)}`;
  if (!isManagedAttachmentId(id)) {
    throw new Error(`test helper produced a non-managed id: ${id}`);
  }
  return id;
}

interface ContainerMetadata {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly createdAt: number;
  readonly principalSha256: string;
}

function metadataFor(id: string, overrides: Partial<ContainerMetadata> = {}): ContainerMetadata {
  return {
    id,
    name: "photo.png",
    mimeType: "image/png",
    size: TEXT_PAYLOAD.byteLength,
    createdAt: CLOCK(),
    principalSha256: sha256Hex(OWNER),
    ...overrides,
  };
}

interface ContainerOptions {
  readonly magic?: string;
  readonly declaredLength?: number;
}

/** Encodes a `PELENAT1` container, with overrides for corruption cases. */
function containerBytes(
  meta: ContainerMetadata | string,
  payload: Uint8Array,
  options: ContainerOptions = {},
): Uint8Array {
  const metaBytes = encoder.encode(typeof meta === "string" ? meta : JSON.stringify(meta));
  const magic = encoder.encode(options.magic ?? MAGIC);
  const declaredLength = options.declaredLength ?? metaBytes.byteLength;
  const out = new Uint8Array(HEADER_BYTES + metaBytes.byteLength + payload.byteLength);
  out.set(magic.subarray(0, 8), 0);
  new DataView(out.buffer).setUint32(8, declaredLength, false);
  out.set(metaBytes, HEADER_BYTES);
  out.set(payload, HEADER_BYTES + metaBytes.byteLength);
  return out;
}

interface ParsedContainer {
  readonly magic: string;
  readonly metaLength: number;
  readonly meta: ContainerMetadata;
  readonly payload: Uint8Array;
}

function parseContainer(bytes: Uint8Array): ParsedContainer {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(HEADER_BYTES);
  const metaLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, false);
  return {
    magic: decoder.decode(bytes.subarray(0, 8)),
    metaLength,
    meta: JSON.parse(decoder.decode(bytes.subarray(HEADER_BYTES, HEADER_BYTES + metaLength))) as ContainerMetadata,
    payload: bytes.subarray(HEADER_BYTES + metaLength),
  };
}

/** Creates the store directory and writes raw bytes at `<id>.asset`. */
async function writeContainerFile(directory: string, id: string, bytes: Uint8Array): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `${id}.asset`);
  await writeFile(path, bytes);
  return path;
}

/** Captures the runtime `FileHandle` prototype so tests can inspect opened handles directly. */
interface InspectableFileHandle {
  readonly fd: number;
  close(): Promise<void>;
  stat(...args: unknown[]): Promise<unknown>;
}

async function getFileHandlePrototype(root: string): Promise<InspectableFileHandle> {
  const probePath = join(root, ".handle-probe");
  const handle = await open(probePath, "w+");
  const proto = Object.getPrototypeOf(handle) as InspectableFileHandle;
  await handle.close();
  await rm(probePath, { force: true });
  return proto;
}

/**
 * Intercepts only the 16-byte plain `Uint8Array` calls from `generateAttachmentId()`,
 * passing other callers (such as Deno's `node:crypto.randomBytes`, which passes a `Buffer`)
 * through to the real `crypto.getRandomValues`, and restores the descriptor cleanly across
 * Node, Bun and Deno.
 */
async function withScriptedAttachmentIdBytes<T>(
  fillByteForCall: (callIndex: number) => number,
  run: (getCallCount: () => number) => Promise<T>,
): Promise<T> {
  const ownDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, "getRandomValues");
  const original = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  let idCallCount = 0;

  const replacement: typeof globalThis.crypto.getRandomValues = (array) => {
    if (
      array instanceof Uint8Array &&
      !Buffer.isBuffer(array) &&
      array.byteLength === 16
    ) {
      const fillByte = fillByteForCall(idCallCount);
      idCallCount += 1;
      array.fill(fillByte);
      return array;
    }
    return original(array);
  };

  Object.defineProperty(globalThis.crypto, "getRandomValues", {
    value: replacement,
    configurable: true,
    writable: true,
  });

  try {
    return await run(() => idCallCount);
  } finally {
    if (ownDescriptor !== undefined) {
      Object.defineProperty(globalThis.crypto, "getRandomValues", ownDescriptor);
    } else {
      Reflect.deleteProperty(globalThis.crypto, "getRandomValues");
    }
  }
}

describe("fileAttachmentStore persistence", () => {
  it("persists metadata and bytes across store instances sharing one directory", async () => {
    const first = await freshStore();
    const stored = await first.store.put(OWNER, uploadOf("clip.mp4"));
    const bytes = await drainStream(await first.store.read(OWNER, stored.id));
    expect(bytes).toEqual(TEXT_PAYLOAD);

    const second = fileAttachmentStore({ directory: first.directory, now: () => CLOCK() + 1 });
    expect(await second.stat(OWNER, stored.id)).toEqual(stored);
    expect(await drainStream(await second.read(OWNER, stored.id))).toEqual(TEXT_PAYLOAD);

    expect(await second.stat(FOREIGNER, stored.id)).toBeNull();
    expect(await second.delete(FOREIGNER, stored.id)).toBe(false);
    expect(await second.stat(OWNER, stored.id)).toEqual(stored);

    expect(await second.delete(OWNER, stored.id)).toBe(true);
    expect(await first.store.stat(OWNER, stored.id)).toBeNull();
    expect(await readdir(first.directory)).toEqual([]);
  });
});

describe("fileAttachmentStore container layout", () => {
  it("writes exactly one PELENAT1 container per managed id and nothing else", async () => {
    const { store, directory } = await freshStore();
    const payload = Uint8Array.from({ length: 300 }, (_, index) => (index * 7) & 0xff);
    const stored = await store.put(OWNER, { name: "clip.mp4", mimeType: "video/mp4", bytes: payload });

    expect(stored.id).toMatch(MANAGED_ATTACHMENT_ID_PATTERN);
    expect(await readdir(directory)).toEqual([`${stored.id}.asset`]);

    const bytes = new Uint8Array(await readFile(join(directory, `${stored.id}.asset`)));
    const parsed = parseContainer(bytes);

    expect(parsed.magic).toBe(MAGIC);
    expect(parsed.metaLength).toBeGreaterThan(0);
    expect(parsed.metaLength).toBeLessThanOrEqual(MAX_METADATA_BYTES);
    expect(parsed.meta).toEqual({
      ...stored,
      principalSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(parsed.payload).toEqual(payload);
    expect(bytes.byteLength).toBe(HEADER_BYTES + parsed.metaLength + parsed.meta.size);

    const other = await store.put(FOREIGNER, { name: "clip.mp4", mimeType: "video/mp4", bytes: payload });
    const otherMeta = parseContainer(
      new Uint8Array(await readFile(join(directory, `${other.id}.asset`))),
    ).meta;
    expect(otherMeta.principalSha256).not.toBe(parsed.meta.principalSha256);
  });

  it("derives every path from the managed id and ignores the original filename", async () => {
    const { store, directory } = await freshStore();
    const names = ["with space.png", "naïve ⛄.png", "照片 (1).png"];
    const stored: StoredChatAttachment[] = [];

    for (const [index, name] of names.entries()) {
      const entry = await store.put(OWNER, {
        name,
        mimeType: "image/png",
        bytes: Uint8Array.from([index]),
      });
      expect(entry.name).toBe(name);
      stored.push(entry);
    }

    const entries = (await readdir(directory)).sort();
    expect(entries).toEqual(stored.map((entry) => `${entry.id}.asset`).sort());
    for (const entry of entries) {
      expect(entry).toMatch(/^att_[0-9a-f]{32}\.asset$/);
      expect(entry).not.toContain("..");
      expect(entry).not.toContain("/");
    }
  });
});

describe("fileAttachmentStore path safety", () => {
  it("rejects traversal and absolute ids without reading outside the configured directory", async () => {
    const { store, root, directory } = await freshStore();
    const valid = await store.put(OWNER, uploadOf());

    const outsideId = attachmentId("outside");
    const outsidePath = join(root, `${outsideId}.asset`);
    await writeFile(outsidePath, containerBytes(metadataFor(outsideId), TEXT_PAYLOAD));

    const attempts = [
      `../${outsideId}.asset`,
      `../${outsideId}`,
      `${valid.id}/../../${outsideId}`,
      `att_${"0".repeat(32)}/../../x`,
      "../",
      "..",
      ".",
      join(root, "secret"),
      "/etc/passwd",
      `att_${"0".repeat(32)}.asset`,
    ];
    for (const id of attempts) {
      expect(await store.stat(OWNER, id), `stat ${id}`).toBeNull();
      expect(await store.read(OWNER, id), `read ${id}`).toBeNull();
      expect(await store.delete(OWNER, id), `delete ${id}`).toBe(false);
    }

    // Valid-shaped ids still resolve strictly inside the configured directory.
    expect(await store.stat(OWNER, outsideId)).toBeNull();
    expect(await store.read(OWNER, outsideId)).toBeNull();
    expect(await store.delete(OWNER, outsideId)).toBe(false);

    expect(existsSync(outsidePath)).toBe(true);
    expect(await readdir(directory)).toEqual([`${valid.id}.asset`]);
  });

  it("keeps foreign principals from reading or deleting the owner's container", async () => {
    const { store, directory } = await freshStore();
    const stored = await store.put(OWNER, uploadOf());
    const path = join(directory, `${stored.id}.asset`);

    expect(await store.stat(FOREIGNER, stored.id)).toBeNull();
    expect(await store.read(FOREIGNER, stored.id)).toBeNull();
    expect(await store.delete(FOREIGNER, stored.id)).toBe(false);

    expect(existsSync(path)).toBe(true);
    expect(await store.stat(OWNER, stored.id)).toEqual(stored);
    expect(await drainStream(await store.read(OWNER, stored.id))).toEqual(TEXT_PAYLOAD);
  });
});

interface CorruptionCase {
  readonly label: string;
  readonly id: string;
  readonly bytes: Uint8Array;
}

/** Every malformed container shape that must fail closed. */
function corruptionCases(): CorruptionCase[] {
  const caseFor = (label: string, build: (id: string) => Uint8Array): CorruptionCase => {
    const id = attachmentId(label);
    return { label, id, bytes: build(id) };
  };

  return [
    caseFor("truncated header", () => Uint8Array.from([0x50, 0x45, 0x4c, 0x45, 0x4e])),
    caseFor("unknown magic", (id) =>
      containerBytes(metadataFor(id), TEXT_PAYLOAD, { magic: "BADMAGIC" }),
    ),
    caseFor("unknown version", (id) =>
      containerBytes(metadataFor(id), TEXT_PAYLOAD, { magic: "PELENAT2" }),
    ),
    caseFor("metadata longer than 4096 bytes", (id) =>
      containerBytes(metadataFor(id, { name: "n".repeat(4200) }), TEXT_PAYLOAD),
    ),
    caseFor("metadata length beyond the file", (id) =>
      containerBytes(metadataFor(id), TEXT_PAYLOAD, { declaredLength: 0xffff_ffff }),
    ),
    caseFor("malformed metadata JSON", () => containerBytes("{id:", TEXT_PAYLOAD)),
    caseFor("metadata id mismatch", () =>
      containerBytes(metadataFor(attachmentId("another-id")), TEXT_PAYLOAD),
    ),
    caseFor("uppercase principal digest", (id) =>
      containerBytes(
        metadataFor(id, { principalSha256: sha256Hex(OWNER).toUpperCase() }),
        TEXT_PAYLOAD,
      ),
    ),
    caseFor("short principal digest", (id) =>
      containerBytes(metadataFor(id, { principalSha256: "abc" }), TEXT_PAYLOAD),
    ),
    caseFor("payload shorter than declared", (id) =>
      containerBytes(metadataFor(id, { size: TEXT_PAYLOAD.byteLength + 6 }), TEXT_PAYLOAD),
    ),
    caseFor("payload longer than declared", (id) =>
      containerBytes(metadataFor(id, { size: 2 }), TEXT_PAYLOAD),
    ),
  ];
}

describe("fileAttachmentStore corruption hardening", () => {
  it("fails closed on malformed containers and never removes them", async () => {
    const { store, directory } = await freshStore();
    const cases = corruptionCases();
    expect(new Set(cases.map((entry) => entry.id)).size).toBe(cases.length);

    for (const testCase of cases) {
      const path = await writeContainerFile(directory, testCase.id, testCase.bytes);

      await expect(store.stat(OWNER, testCase.id), `${testCase.label}: stat`).rejects.toThrow();
      await expect(store.read(OWNER, testCase.id), `${testCase.label}: read`).rejects.toThrow();
      await expect(store.delete(OWNER, testCase.id), `${testCase.label}: delete`).rejects.toThrow();

      expect(existsSync(path), `${testCase.label}: must not remove the record`).toBe(true);
    }

    // Corruption is isolated: a healthy record beside the broken ones still works.
    const healthy = await store.put(OWNER, uploadOf("healthy.png"));
    expect(await store.stat(OWNER, healthy.id)).toEqual(healthy);
    expect(await drainStream(await store.read(OWNER, healthy.id))).toEqual(TEXT_PAYLOAD);
  });

  it("refuses symlinked and non-regular container paths", async () => {
    const { store, root, directory } = await freshStore();
    await mkdir(directory, { recursive: true, mode: 0o700 });

    const symlinkedId = attachmentId("symlink");
    const target = join(root, "outside-target.asset");
    const symlinkPath = join(directory, `${symlinkedId}.asset`);
    await writeFile(target, containerBytes(metadataFor(symlinkedId), TEXT_PAYLOAD));
    await symlink(target, symlinkPath);

    await expect(store.stat(OWNER, symlinkedId), "symlink stat").rejects.toThrow();
    await expect(store.read(OWNER, symlinkedId), "symlink read").rejects.toThrow();
    await expect(store.delete(OWNER, symlinkedId), "symlink delete").rejects.toThrow();
    expect((await lstat(symlinkPath)).isSymbolicLink(), "symlink entry must survive").toBe(true);
    expect(existsSync(target), "symlink target must survive").toBe(true);

    const directoryId = attachmentId("directory");
    const decoy = join(directory, `${directoryId}.asset`);
    await mkdir(decoy);
    await expect(store.stat(OWNER, directoryId), "directory stat").rejects.toThrow();
    await expect(store.read(OWNER, directoryId), "directory read").rejects.toThrow();
    await expect(store.delete(OWNER, directoryId), "directory delete").rejects.toThrow();
    expect((await lstat(decoy)).isDirectory(), "non-regular path must survive").toBe(true);
  });

  it("fails closed on symlinks when O_NOFOLLOW is unavailable (lstat + handle identity fallback)", async () => {
    const root = await makeRoot();
    const directory = join(root, "attachments");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const store = createFileAttachmentStoreForTest({ directory, now: CLOCK }, { noFollowFlag: 0 });

    const symlinkedId = attachmentId("no-nofollow-symlink");
    const target = join(root, "outside-valid.asset");
    const symlinkPath = join(directory, `${symlinkedId}.asset`);
    await writeFile(target, containerBytes(metadataFor(symlinkedId), TEXT_PAYLOAD));
    await symlink(target, symlinkPath);

    await expect(store.stat(OWNER, symlinkedId), "symlink stat").rejects.toThrow(/regular file/i);
    await expect(store.read(OWNER, symlinkedId), "symlink read").rejects.toThrow(/regular file/i);
    await expect(store.delete(OWNER, symlinkedId), "symlink delete").rejects.toThrow(/regular file/i);
    expect((await lstat(symlinkPath)).isSymbolicLink(), "symlink entry must survive").toBe(true);
    expect(existsSync(target), "symlink target must survive").toBe(true);

    // Regular containers still work cleanly when O_NOFOLLOW is unavailable.
    const stored = await store.put(OWNER, uploadOf("regular.png"));
    expect(await store.stat(OWNER, stored.id)).toEqual(stored);
    expect(await drainStream(await store.read(OWNER, stored.id))).toEqual(TEXT_PAYLOAD);
    expect(await store.delete(OWNER, stored.id)).toBe(true);
  });

  it("fails closed and closes handle on TOCTOU symlink swap between lstat and open when O_NOFOLLOW is unavailable", async () => {
    const root = await makeRoot();
    const directory = join(root, "attachments");
    await mkdir(directory, { recursive: true, mode: 0o700 });

    const swappedId = attachmentId("no-nofollow-toctou");
    const containerPath = join(directory, `${swappedId}.asset`);
    const outsideTarget = join(root, "outside-swap-target.asset");
    await writeFile(outsideTarget, containerBytes(metadataFor(swappedId), TEXT_PAYLOAD));

    const openedHandles: InspectableFileHandle[] = [];
    const store = createFileAttachmentStoreForTest(
      { directory, now: CLOCK },
      {
        noFollowFlag: 0,
        open: (async (path, flags, mode) => {
          if (path === containerPath) {
            // Simulate a race replacing the regular file with a symlink after lstat succeeded.
            await unlink(containerPath);
            await symlink(outsideTarget, containerPath);
          }
          const handle = await open(path, flags, mode);
          openedHandles.push(handle as unknown as InspectableFileHandle);
          return handle;
        }) as typeof open,
      },
    );

    for (const op of ["stat", "read", "delete"] as const) {
      await rm(containerPath, { force: true });
      await writeFile(containerPath, containerBytes(metadataFor(swappedId), TEXT_PAYLOAD));
      await expect(store[op](OWNER, swappedId), `TOCTOU ${op}`).rejects.toThrow(/regular file/i);
      expect(openedHandles.at(-1)?.fd, `TOCTOU ${op} must close handle`).toBe(-1);
      expect(existsSync(outsideTarget), `TOCTOU ${op} must not delete target`).toBe(true);
    }
  });

  it("fails closed and closes handle on same-inode TOCTOU symlink swap when O_NOFOLLOW is unavailable", async () => {
    const root = await makeRoot();
    const directory = join(root, "attachments");
    await mkdir(directory, { recursive: true, mode: 0o700 });

    const swappedId = attachmentId("no-nofollow-same-inode-toctou");
    const containerPath = join(directory, `${swappedId}.asset`);
    const movedTarget = join(root, "moved-same-inode.asset");

    const openedHandles: InspectableFileHandle[] = [];
    const store = createFileAttachmentStoreForTest(
      { directory, now: CLOCK },
      {
        noFollowFlag: 0,
        open: (async (path, flags, mode) => {
          if (path === containerPath) {
            // Move the original regular file to another path (preserving dev/ino) and
            // replace the container path with a symlink pointing to that same inode.
            await rename(containerPath, movedTarget);
            await symlink(movedTarget, containerPath);
          }
          const handle = await open(path, flags, mode);
          openedHandles.push(handle as unknown as InspectableFileHandle);
          return handle;
        }) as typeof open,
      },
    );

    const resetContainer = async (): Promise<void> => {
      await rm(containerPath, { force: true });
      await rm(movedTarget, { force: true });
      await writeFile(containerPath, containerBytes(metadataFor(swappedId), TEXT_PAYLOAD));
    };

    await resetContainer();
    expect(await store.stat(OWNER, swappedId), "same-inode TOCTOU stat").toBeNull();
    expect(openedHandles.at(-1)?.fd, "same-inode TOCTOU stat must close handle").toBe(-1);
    expect((await lstat(containerPath)).isSymbolicLink(), "stat must keep symlink intact").toBe(true);
    expect(existsSync(movedTarget), "stat must keep moved target intact").toBe(true);

    await resetContainer();
    expect(await store.read(OWNER, swappedId), "same-inode TOCTOU read").toBeNull();
    expect(openedHandles.at(-1)?.fd, "same-inode TOCTOU read must close handle").toBe(-1);
    expect((await lstat(containerPath)).isSymbolicLink(), "read must keep symlink intact").toBe(true);
    expect(existsSync(movedTarget), "read must keep moved target intact").toBe(true);

    await resetContainer();
    expect(await store.delete(OWNER, swappedId), "same-inode TOCTOU delete").toBe(false);
    expect(openedHandles.at(-1)?.fd, "same-inode TOCTOU delete must close handle").toBe(-1);
    expect((await lstat(containerPath)).isSymbolicLink(), "delete must not unlink symlink").toBe(true);
    expect(existsSync(movedTarget), "delete must keep moved target intact").toBe(true);
  });

  it("fails closed and closes handle when post-open lstat sees ENOENT in no-O_NOFOLLOW fallback", async () => {
    const root = await makeRoot();
    const directory = join(root, "attachments");
    await mkdir(directory, { recursive: true, mode: 0o700 });

    const vanishedId = attachmentId("no-nofollow-post-open-enoent");
    const containerPath = join(directory, `${vanishedId}.asset`);
    await writeFile(containerPath, containerBytes(metadataFor(vanishedId), TEXT_PAYLOAD));

    const openedHandles: InspectableFileHandle[] = [];
    let lstatCalls = 0;
    const store = createFileAttachmentStoreForTest(
      { directory, now: CLOCK },
      {
        noFollowFlag: 0,
        lstat: (async (path, options) => {
          lstatCalls += 1;
          if (path === containerPath && lstatCalls % 2 === 0) {
            const error = Object.assign(new Error("ENOENT: no such file or directory"), {
              code: "ENOENT",
            });
            throw error;
          }
          return await lstat(path, options as Parameters<typeof lstat>[1]);
        }) as typeof lstat,
        open: (async (path, flags, mode) => {
          const handle = await open(path, flags, mode);
          openedHandles.push(handle as unknown as InspectableFileHandle);
          return handle;
        }) as typeof open,
      },
    );

    expect(await store.stat(OWNER, vanishedId)).toBeNull();
    expect(openedHandles.at(-1)?.fd).toBe(-1);
    expect(await store.read(OWNER, vanishedId)).toBeNull();
    expect(openedHandles.at(-1)?.fd).toBe(-1);
    expect(await store.delete(OWNER, vanishedId)).toBe(false);
    expect(openedHandles.at(-1)?.fd).toBe(-1);
    expect(existsSync(containerPath)).toBe(true);
    expect(lstatCalls).toBe(6);
  });
});

describe("fileAttachmentStore input validation", () => {
  it("rejects invalid filenames without creating the directory or writing files", async () => {
    const { store, directory } = await freshStore();
    const invalidNames = [
      "",
      ".",
      "..",
      "dir/file.png",
      "dir\\file.png",
      "bad\u0000name.png",
      "line\nbreak.png",
      "a".repeat(256),
      "\uD800.png",
    ];

    for (const name of invalidNames) {
      await expect(
        store.put(OWNER, { name, mimeType: "image/png", bytes: TEXT_PAYLOAD }),
        `filename ${JSON.stringify(name)}`,
      ).rejects.toThrow(TypeError);
    }

    expect(existsSync(directory)).toBe(false);
  });

  it("rejects disallowed or unnormalized MIME types without writing to disk", async () => {
    const { store, directory } = await freshStore();
    const invalidMimeTypes = [
      "IMAGE/PNG",
      " image/png ",
      "image/png; charset=utf-8",
      "application/octet-stream",
      "text/html",
      "image/svg+xml",
      "",
    ];

    for (const mimeType of invalidMimeTypes) {
      await expect(
        store.put(OWNER, { name: "photo.png", mimeType, bytes: TEXT_PAYLOAD }),
        `mimeType ${JSON.stringify(mimeType)}`,
      ).rejects.toThrow(TypeError);
    }

    expect(existsSync(directory)).toBe(false);
  });

  it("rejects invalid clock timestamps without writing to disk", async () => {
    const badTimestamps: readonly [string, () => number, typeof RangeError | typeof TypeError][] = [
      ["negative", () => -1, RangeError],
      ["NaN", () => Number.NaN, RangeError],
      ["+Infinity", () => Number.POSITIVE_INFINITY, RangeError],
      ["-Infinity", () => Number.NEGATIVE_INFINITY, RangeError],
      ["non-number", () => "1700000000000" as unknown as number, TypeError],
    ];

    for (const [label, badNow, ErrorClass] of badTimestamps) {
      const root = await makeRoot();
      const directory = join(root, "attachments");
      const store = fileAttachmentStore({ directory, now: badNow });

      await expect(store.put(OWNER, uploadOf()), label).rejects.toThrow(ErrorClass);
      expect(existsSync(directory), `${label}: must not create directory`).toBe(false);
    }
  });
});

describe("fileAttachmentStore write hygiene", () => {
  it("retries with a fresh ID on EEXIST collision without overwriting the existing container", async () => {
    const { store, directory } = await freshStore();
    const sequence = [0x11, 0x11, 0x22];
    const firstPayload = Uint8Array.from([1, 2, 3, 4]);
    const secondPayload = Uint8Array.from([5, 6, 7, 8, 9]);

    const { first, second, idCalls } = await withScriptedAttachmentIdBytes(
      (callIndex) => sequence[callIndex] ?? 0xff,
      async (getCallCount) => {
        const firstEntry = await store.put(OWNER, uploadOf("first.png", firstPayload));
        const secondEntry = await store.put(OWNER, uploadOf("second.png", secondPayload));
        return { first: firstEntry, second: secondEntry, idCalls: getCallCount() };
      },
    );

    expect(idCalls).toBe(3);
    expect(first.id).toBe(`att_${"11".repeat(16)}`);
    expect(second.id).toBe(`att_${"22".repeat(16)}`);
    expect(await store.stat(OWNER, first.id)).toEqual(first);
    expect(await drainStream(await store.read(OWNER, first.id))).toEqual(firstPayload);
    expect(await store.stat(OWNER, second.id)).toEqual(second);
    expect(await drainStream(await store.read(OWNER, second.id))).toEqual(secondPayload);
    expect((await readdir(directory)).sort()).toEqual([`${first.id}.asset`, `${second.id}.asset`].sort());
  });

  it("rejects after exhausting 8 EEXIST ID collision attempts with zero temp leftovers", async () => {
    const { store, directory } = await freshStore();
    const firstPayload = Uint8Array.from([9, 8, 7]);

    const { first, idCalls } = await withScriptedAttachmentIdBytes(
      () => 0xaa,
      async (getCallCount) => {
        const firstEntry = await store.put(OWNER, uploadOf("existing.png", firstPayload));
        await expect(
          store.put(OWNER, uploadOf("colliding.png", Uint8Array.from([1]))),
        ).rejects.toThrow(/unique/i);
        return { first: firstEntry, idCalls: getCallCount() };
      },
    );

    expect(idCalls).toBe(9);
    expect(await store.stat(OWNER, first.id)).toEqual(first);
    expect(await drainStream(await store.read(OWNER, first.id))).toEqual(firstPayload);
    expect(await readdir(directory)).toEqual([`${first.id}.asset`]);
  });

  it("never leaves temp files behind after failed, mid-write aborted or successful writes", async () => {
    const { store, directory } = await freshStore();

    await expect(store.put("", uploadOf()), "empty principal").rejects.toThrow();

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(store.put(OWNER, uploadOf(), preAborted.signal), "pre-aborted").rejects.toThrow();

    const midFlight = new AbortController();
    let seenTempFile = false;
    let abortedMidWrite = false;
    const abortedDescriptor = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted")!;
    const abortedSpy = vi.spyOn(midFlight.signal, "aborted", "get").mockImplementation(() => {
      if (!abortedMidWrite && existsSync(directory)) {
        const current = readdirSync(directory);
        if (current.some((entry) => entry.endsWith(".tmp"))) {
          seenTempFile = true;
          abortedMidWrite = true;
          midFlight.abort();
          return true;
        }
      }
      return Boolean(abortedDescriptor.get!.call(midFlight.signal));
    });

    try {
      await expect(
        store.put(
          OWNER,
          { name: "big.png", mimeType: "image/png", bytes: new Uint8Array(256 * 1024) },
          midFlight.signal,
        ),
        "mid-write abort",
      ).rejects.toThrow();
    } finally {
      abortedSpy.mockRestore();
    }
    expect(seenTempFile, "abort must occur after temp file creation").toBe(true);
    expect(await readdir(directory)).toEqual([]);

    const stored = await store.put(OWNER, uploadOf());
    expect(isManagedAttachmentId(stored.id)).toBe(true);

    const entries = await readdir(directory);
    expect(entries.filter((entry) => entry.endsWith(".tmp"))).toEqual([]);
    expect(entries).toEqual([`${stored.id}.asset`]);
  });

  it.each([
    { label: "with default O_NOFOLLOW", noFollowFlag: undefined },
    { label: "with O_NOFOLLOW disabled", noFollowFlag: 0 },
  ])(
    "closes handles for completed, aborted, canceled and mid-stream truncated reads ($label)",
    async ({ noFollowFlag }) => {
      const root = await makeRoot();
      const directory = join(root, "attachments");
      const store =
        noFollowFlag === undefined
          ? fileAttachmentStore({ directory, now: CLOCK })
          : createFileAttachmentStoreForTest({ directory, now: CLOCK }, { noFollowFlag });
      const handleProto = await getFileHandlePrototype(root);
    const small = await store.put(OWNER, uploadOf("small.png", TEXT_PAYLOAD));
    const largePayload = Uint8Array.from({ length: 48 * 1024 }, (_, index) => index & 0xff);
    const large = await store.put(OWNER, uploadOf("large.png", largePayload));

    for (let index = 0; index < 64; index += 1) {
      expect(await drainStream(await store.read(OWNER, small.id))).toEqual(TEXT_PAYLOAD);
    }

    const openedHandles: InspectableFileHandle[] = [];
    const origStat = handleProto.stat;
    const statSpy = vi.spyOn(handleProto, "stat").mockImplementation(function (
      this: InspectableFileHandle,
      ...args: unknown[]
    ) {
      openedHandles.push(this);
      return origStat.apply(this, args);
    });

    try {
      // 1. Abort an active stream.
      const abortController = new AbortController();
      const abortedStream = await store.read(OWNER, large.id, abortController.signal);
      expect(abortedStream).not.toBeNull();
      const abortedHandle = openedHandles.at(-1)!;
      expect(abortedHandle.fd).toBeGreaterThanOrEqual(0);
      abortController.abort();
      await drainStream(abortedStream!).catch(() => null);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      expect(abortedHandle.fd).toBe(-1);

      // 2. Cancel mid-stream via reader.cancel() on a multi-chunk payload.
      const midCancelStream = await store.read(OWNER, large.id);
      expect(midCancelStream).not.toBeNull();
      const midCancelHandle = openedHandles.at(-1)!;
      expect(midCancelHandle.fd).toBeGreaterThanOrEqual(0);
      const midReader = midCancelStream!.getReader();
      const firstChunk = await midReader.read();
      expect(firstChunk.done).toBe(false);
      expect(firstChunk.value).toEqual(largePayload.subarray(0, firstChunk.value!.byteLength));
      await midReader.cancel("stop-early");
      await midReader.closed;
      expect(midCancelHandle.fd).toBe(-1);

      // 3. Cancel immediately after reading the final chunk while closeHandle() is pending
      //    (must close the handle cleanly without triggering ERR_INVALID_STATE).
      const unhandledRejections: unknown[] = [];
      const onUnhandled = (reason: unknown): void => {
        unhandledRejections.push(reason);
      };
      process.on("unhandledRejection", onUnhandled);
      try {
        const finalCancelStream = await store.read(OWNER, small.id);
        expect(finalCancelStream).not.toBeNull();
        const finalHandle = openedHandles.at(-1)!;
        expect(finalHandle.fd).toBeGreaterThanOrEqual(0);
        let releaseClose!: () => void;
        const closeGate = new Promise<void>((resolve) => {
          releaseClose = resolve;
        });
        const origClose = finalHandle.close.bind(finalHandle);
        finalHandle.close = async (): Promise<void> => {
          await closeGate;
          await origClose();
        };

        const finalReader = finalCancelStream!.getReader();
        const onlyChunk = await finalReader.read();
        expect(onlyChunk.done).toBe(false);
        expect(onlyChunk.value).toEqual(TEXT_PAYLOAD);
        const cancelPromise = finalReader.cancel("done-after-final-chunk");
        releaseClose();
        await cancelPromise;
        await finalReader.closed;
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        expect(finalHandle.fd).toBe(-1);
        expect(unhandledRejections).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }

      // 4. Truncate the container file mid-stream and confirm error + handle closure.
      const truncStream = await store.read(OWNER, large.id);
      expect(truncStream).not.toBeNull();
      const truncHandle = openedHandles.at(-1)!;
      expect(truncHandle.fd).toBeGreaterThanOrEqual(0);
      const truncReader = truncStream!.getReader();
      const initialChunk = await truncReader.read();
      expect(initialChunk.done).toBe(false);
      await truncate(join(directory, `${large.id}.asset`), 100);
      await expect(truncReader.read()).rejects.toThrow(/corrupt/i);
      expect(truncHandle.fd).toBe(-1);

      expect(await store.delete(OWNER, small.id)).toBe(true);
      if (noFollowFlag === 0) {
        expect(statSpy).toHaveBeenCalledWith({ bigint: true });
      }
    } finally {
      statSpy.mockRestore();
    }
  },
  );

  it.skipIf(process.platform === "win32")("restricts directory and container permissions", async () => {
    const { store, directory } = await freshStore();
    const stored = await store.put(OWNER, uploadOf());

    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, `${stored.id}.asset`))).mode & 0o777).toBe(0o600);
  });

  it("copies Node Buffer inputs independently and isolates read chunks from caller mutation", async () => {
    const { store } = await freshStore();
    const backing = Buffer.alloc(20_000);
    for (let index = 0; index < backing.byteLength; index += 1) {
      backing[index] = (index * 29 + 3) & 0xff;
    }
    const callerBuffer = backing.subarray(16, 16 + 18_000);
    const expected = Uint8Array.from(callerBuffer);

    const putPromise = store.put(OWNER, {
      name: "buffer.png",
      mimeType: "image/png",
      bytes: callerBuffer,
    });
    // Mutate synchronously while put() is in flight to catch Buffer.prototype.slice aliasing.
    callerBuffer.fill(0xff);
    backing.fill(0xee);

    const stored = await putPromise;
    expect(stored.size).toBe(expected.byteLength);

    const firstStream = await store.read(OWNER, stored.id);
    expect(firstStream).not.toBeNull();
    const firstReader = firstStream!.getReader();
    const collectedChunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await firstReader.read();
      if (done) {
        break;
      }
      collectedChunks.push(Uint8Array.from(value));
      value.fill(0x00);
    }
    expect(collectedChunks.length).toBeGreaterThan(1);
    expect(Buffer.concat(collectedChunks)).toEqual(Buffer.from(expected));

    expect(await drainStream(await store.read(OWNER, stored.id))).toEqual(expected);
  });
});

describe("fileAttachmentStore options", () => {
  it("rejects empty or whitespace-only directories at construction", () => {
    for (const directory of ["", " ", "   ", "\t\n "]) {
      expect(() => fileAttachmentStore({ directory }), JSON.stringify(directory)).toThrow();
    }
  });

  it("keeps internal test hooks out of the public @pelen/kit/chat/fs barrel", () => {
    expect(Object.keys(chatFsExports)).toEqual(["fileAttachmentStore"]);
  });
});
