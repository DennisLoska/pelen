import { afterEach, beforeEach, vi } from "vitest";
import {
  scriptedReply,
  type ChatAttachmentRef,
  type ChatRequest,
} from "../../../src/chat/index.js";
import { deferred } from "../../helpers/async.js";

export interface ObjectUrlSpies {
  createObjectURL: ReturnType<typeof vi.fn<(blob: Blob | MediaSource) => string>>;
  revokeObjectURL: ReturnType<typeof vi.fn<(url: string) => void>>;
}

export function installObjectUrlSpies(): ObjectUrlSpies {
  const createObjectURL = vi.fn<(blob: Blob | MediaSource) => string>();
  const revokeObjectURL = vi.fn<(url: string) => void>();
  const originalCreateObjectURL: typeof URL.createObjectURL | undefined = URL.createObjectURL;
  const originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined = URL.revokeObjectURL;
  let previewCounter = 0;

  beforeEach(() => {
    previewCounter = 0;
    createObjectURL.mockReset();
    createObjectURL.mockImplementation(() => `blob:preview-${(previewCounter += 1)}`);
    revokeObjectURL.mockReset();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
  });

  afterEach(() => {
    if (originalCreateObjectURL === undefined) {
      delete (URL as unknown as Record<string, unknown>)["createObjectURL"];
    } else {
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        writable: true,
        value: originalCreateObjectURL,
      });
    }
    if (originalRevokeObjectURL === undefined) {
      delete (URL as unknown as Record<string, unknown>)["revokeObjectURL"];
    } else {
      Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        writable: true,
        value: originalRevokeObjectURL,
      });
    }
  });

  return { createObjectURL, revokeObjectURL };
}

export function makeFile(name: string, type: string, size = 8): File {
  const file = new File([new Uint8Array(Math.min(size, 8))], name, { type });
  Object.defineProperty(file, "size", { configurable: true, value: size });
  return file;
}

export function createCanonicalRefFactory(): (file: File) => ChatAttachmentRef {
  let refCounter = 0;
  return (file: File): ChatAttachmentRef => {
    refCounter += 1;
    const id = `att_${refCounter.toString(16).padStart(32, "0")}`;
    return {
      id,
      name: file.name,
      mimeType: file.type,
      size: file.size,
      url: `/api/chat/attachments/${id}`,
    };
  };
}

export interface UploadHandle {
  file: File;
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
  resolve: (ref: ChatAttachmentRef) => void;
  reject: (error: unknown) => void;
}

export function deferredUploads() {
  const calls: UploadHandle[] = [];
  const upload = vi.fn(
    (file: File, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => {
      const result = deferred<ChatAttachmentRef>();
      calls.push({
        file,
        signal: options.signal,
        onProgress: options.onProgress,
        resolve: result.resolve,
        reject: result.reject,
      });
      return result.promise;
    },
  );
  return { upload, calls };
}

export function recordingTransport() {
  const requests: ChatRequest[] = [];
  const transport = vi.fn(async function* (req: ChatRequest) {
    requests.push(req);
    yield* scriptedReply("ok", { sessionId: "s1", messageId: `m${requests.length}` });
  });
  return { transport, requests };
}

export function pendingFetch() {
  return vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
}

export function deleteFetch() {
  return vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
}

export async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
}
