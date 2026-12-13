/**
 * Filesystem Chat Attachment Store tests: shared conformance, restart persistence, the
 * `PELENAT1` container layout, ID-only paths, principal isolation and fail-closed
 * corruption hardening.
 *
 * Corruption policy under test: missing files and foreign principals are ordinary misses
 * (`null` / `false`), while malformed containers reject with an `Error` and are never
 * partially trusted or removed.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isManagedAttachmentId } from "../../../src/chat/attachment-policy.js";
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

function isReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ReadableStream<Uint8Array>).getReader === "function"
  );
}

/** Accepts a miss or a rejection, but never a value that exposes container contents. */
async function expectNoDisclosure(run: () => Promise<unknown>, label: string): Promise<void> {
  let result: unknown;
  try {
    result = await run();
  } catch (error) {
    expect(error, `${label}: a fail-closed error`).toBeInstanceOf(Error);
    return;
  }
  if (result === null || result === false) {
    return;
  }
  if (isReadableStream(result)) {
    try {
      const bytes = await drainStream(result);
      if (bytes === null || bytes.byteLength === 0) {
        return;
      }
    } catch (error) {
      expect(error, `${label}: a fail-closed stream error`).toBeInstanceOf(Error);
      return;
    }
  }
  throw new Error(`${label}: exposed data instead of failing closed`);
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
    await writeFile(target, containerBytes(metadataFor(symlinkedId), TEXT_PAYLOAD));
    await symlink(target, join(directory, `${symlinkedId}.asset`));

    await expectNoDisclosure(() => store.stat(OWNER, symlinkedId), "symlink stat");
    await expectNoDisclosure(async () => await store.read(OWNER, symlinkedId), "symlink read");
    try {
      await store.delete(OWNER, symlinkedId);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
    }
    expect(existsSync(target), "symlink target must survive").toBe(true);

    const directoryId = attachmentId("directory");
    const decoy = join(directory, `${directoryId}.asset`);
    await mkdir(decoy);
    await expectNoDisclosure(() => store.stat(OWNER, directoryId), "directory stat");
    await expectNoDisclosure(async () => await store.read(OWNER, directoryId), "directory read");
    try {
      await store.delete(OWNER, directoryId);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
    }
    expect((await stat(decoy)).isDirectory(), "non-regular path must survive").toBe(true);
  });
});

describe("fileAttachmentStore write hygiene", () => {
  it("never leaves temp files behind after failed, aborted or successful writes", async () => {
    const { store, directory } = await freshStore();

    await expect(store.put("", uploadOf()), "empty principal").rejects.toThrow();

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(store.put(OWNER, uploadOf(), preAborted.signal), "pre-aborted").rejects.toThrow();

    const midFlight = new AbortController();
    const pending = store.put(
      OWNER,
      { name: "big.bin", mimeType: "application/octet-stream", bytes: new Uint8Array(4 * 1024 * 1024) },
      midFlight.signal,
    );
    midFlight.abort();
    await pending.then(
      () => undefined,
      () => undefined,
    );

    const stored = await store.put(OWNER, uploadOf());
    expect(isManagedAttachmentId(stored.id)).toBe(true);

    const entries = await readdir(directory);
    expect(entries.filter((entry) => entry.endsWith(".tmp"))).toEqual([]);
    for (const entry of entries) {
      expect(entry).toMatch(/^att_[0-9a-f]{32}\.asset$/);
    }
  });

  it("closes handles for completed and aborted streams", async () => {
    const { store } = await freshStore();
    const stored = await store.put(OWNER, uploadOf());

    for (let index = 0; index < 64; index += 1) {
      expect(await drainStream(await store.read(OWNER, stored.id))).toEqual(TEXT_PAYLOAD);
    }

    const controller = new AbortController();
    const stream = await store.read(OWNER, stored.id, controller.signal);
    expect(stream).not.toBeNull();
    controller.abort();
    await drainStream(stream!).catch(() => null);

    expect(await store.delete(OWNER, stored.id)).toBe(true);
  });

  it.skipIf(process.platform === "win32")("restricts directory and container permissions", async () => {
    const { store, directory } = await freshStore();
    const stored = await store.put(OWNER, uploadOf());

    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, `${stored.id}.asset`))).mode & 0o777).toBe(0o600);
  });
});

describe("fileAttachmentStore options", () => {
  it("rejects empty or whitespace-only directories at construction", () => {
    for (const directory of ["", " ", "   ", "\t\n "]) {
      expect(() => fileAttachmentStore({ directory }), JSON.stringify(directory)).toThrow();
    }
  });
});
