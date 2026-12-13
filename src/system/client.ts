import type { SystemSnapshot, SystemTelemetryClient } from "./types.js";

import { systemEndpoints } from "./endpoints.js";

/** Options for {@link sseSystemTelemetryClient}. */
export interface SseSystemTelemetryClientOptions {
  /**
   * Extra request headers sent with the stream request and with one-shot `snapshotEndpoint`
   * requests. The stream request sets `accept: text/event-stream` unless provided here.
   *
   * @default undefined
   */
  headers?: HeadersInit;
  /**
   * Fetch `credentials` mode for every request. Omitted from the request when unset, so the
   * Fetch default (`"same-origin"`) applies.
   *
   * @default undefined
   */
  credentials?: RequestCredentials;
  /**
   * Fetch implementation used for every request.
   *
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch;
  /**
   * System Snapshot URL for one-shot `snapshot()` calls. When unset, `snapshot()` opens the
   * stream endpoint and resolves with its first System Snapshot.
   *
   * @default undefined
   */
  snapshotEndpoint?: string;
}

interface ParsedSseFrame {
  event?: string;
  data: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSystemSnapshot(value: unknown): value is SystemSnapshot {
  return (
    isRecord(value) &&
    typeof value.timestamp === "number" &&
    typeof value.platform === "string" &&
    typeof value.uptimeSec === "number" &&
    isRecord(value.cpu) &&
    typeof value.cpu.usagePercent === "number" &&
    Array.isArray(value.cpu.cores) &&
    Array.isArray(value.cpu.loadAvg) &&
    isRecord(value.memory) &&
    typeof value.memory.totalBytes === "number" &&
    Array.isArray(value.gpus) &&
    Array.isArray(value.disks)
  );
}

function parseSnapshotData(data: string): SystemSnapshot | undefined {
  try {
    const parsed: unknown = JSON.parse(data);
    return isSystemSnapshot(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function createFrameParser(): {
  push(chunk: Uint8Array): ParsedSseFrame[];
  flush(): ParsedSseFrame[];
} {
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let skipLeadingLf = false;
  let eventName: string | undefined;
  let dataLines: string[] = [];

  function dispatch(out: ParsedSseFrame[]): void {
    if (dataLines.length > 0) {
      out.push({ ...(eventName !== undefined ? { event: eventName } : {}), data: dataLines.join("\n") });
    }
    eventName = undefined;
    dataLines = [];
  }

  function processLine(line: string, out: ParsedSseFrame[]): void {
    if (line.length === 0) {
      dispatch(out);
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") eventName = value;
    else if (field === "data") dataLines.push(value);
  }

  function drain(final: boolean, out: ParsedSseFrame[]): void {
    let start = 0;
    if (skipLeadingLf && buffer.length > 0) {
      skipLeadingLf = false;
      if (buffer[0] === "\n") start = 1;
    }
    while (start < buffer.length) {
      let nl = -1;
      for (let i = start; i < buffer.length; i += 1) {
        if (buffer[i] === "\n" || buffer[i] === "\r") {
          nl = i;
          break;
        }
      }
      if (nl === -1) break;
      const ch = buffer[nl];
      processLine(buffer.slice(start, nl), out);
      if (ch === "\n") {
        start = nl + 1;
      } else if (nl + 1 < buffer.length) {
        start = buffer[nl + 1] === "\n" ? nl + 2 : nl + 1;
      } else {
        start = nl + 1;
        skipLeadingLf = true;
      }
    }
    if (start > 0) buffer = buffer.slice(start);
    if (final) {
      skipLeadingLf = false;
      if (buffer.length > 0) {
        processLine(buffer, out);
        buffer = "";
      }
      dispatch(out);
    }
  }

  return {
    push(chunk) {
      buffer += decoder.decode(chunk, { stream: true });
      const out: ParsedSseFrame[] = [];
      drain(false, out);
      return out;
    },
    flush() {
      buffer += decoder.decode();
      const out: ParsedSseFrame[] = [];
      drain(true, out);
      return out;
    },
  };
}

type FetchFn = (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch>;

const defaultFetch: FetchFn = (input, reqInit) => globalThis.fetch(input, reqInit);

async function fetchSnapshotWith(
  fetchImpl: FetchFn,
  endpoint: string,
  init?: RequestInit,
): Promise<SystemSnapshot> {
  const headers = new Headers(init?.headers);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  const response = await fetchImpl(endpoint, { ...init, headers });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Failed to fetch system snapshot: HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!isSystemSnapshot(payload)) {
    throw new Error("Invalid system snapshot payload");
  }
  return payload;
}

/**
 * Fetches a single System Snapshot JSON payload.
 *
 * @param endpoint - System Snapshot URL. Defaults to `systemEndpoints().snapshot` (`"/api/system"`).
 * @default "/api/system"
 * @param init - Extra `RequestInit`; `accept: application/json` is added unless set.
 * @returns The validated System Snapshot.
 * @throws {Error} When the response is not OK or the payload is not a System Snapshot.
 * @example
 * ```ts
 * import { fetchSystemSnapshot } from "@pelen/kit/system";
 *
 * const snapshot = await fetchSystemSnapshot(); // GET "/api/system"
 * console.log(snapshot.cpu.usagePercent);
 * ```
 */
export async function fetchSystemSnapshot(
  endpoint?: string,
  init?: RequestInit,
): Promise<SystemSnapshot> {
  return fetchSnapshotWith(defaultFetch, endpoint ?? systemEndpoints().snapshot, init);
}

/**
 * Creates a `SystemTelemetryClient` consuming an SSE endpoint emitting
 * `event: snapshot\ndata: <SystemSnapshot JSON>\n\n` frames.
 *
 * @param endpoint - System Snapshot SSE stream URL. Defaults to `systemEndpoints().stream`
 *   (`"/api/system/stream"`).
 * @default "/api/system/stream"
 * @param opts - Headers, credentials, fetch and an optional `snapshotEndpoint` for one-shot
 *   `snapshot()` reads (without it, `snapshot()` reads the first stream frame).
 * @returns A client exposing `stream()` and `snapshot()`.
 * @example
 * ```ts
 * import { sseSystemTelemetryClient, systemEndpoints } from "@pelen/kit/system";
 *
 * const client = sseSystemTelemetryClient(undefined, {
 *   snapshotEndpoint: systemEndpoints().snapshot,
 * }); // streams from "/api/system/stream"
 * ```
 */
export function sseSystemTelemetryClient(
  endpoint?: string,
  opts?: SseSystemTelemetryClientOptions,
): SystemTelemetryClient {
  const streamEndpoint = endpoint ?? systemEndpoints().stream;
  const getFetch = (): FetchFn => opts?.fetch ?? defaultFetch;

  async function* stream(signal?: AbortSignal): AsyncIterable<SystemSnapshot> {
    if (signal?.aborted) return;

    const headers = new Headers(opts?.headers);
    if (!headers.has("accept")) headers.set("accept", "text/event-stream");

    let response: Response;
    try {
      response = await getFetch()(streamEndpoint, {
        method: "GET",
        headers,
        ...(opts?.credentials !== undefined ? { credentials: opts.credentials } : {}),
        ...(signal !== undefined ? { signal } : {}),
      });
    } catch (err) {
      if (signal?.aborted) return;
      throw err;
    }

    if (signal?.aborted) {
      await response.body?.cancel().catch(() => {});
      return;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Failed to open system telemetry stream: HTTP ${response.status}`);
    }
    if (response.body === null) return;

    const reader = response.body.getReader();
    const parser = createFrameParser();
    let doneReading = false;
    const onAbort = (): void => {
      void reader.cancel().catch(() => {});
    };

    if (signal !== undefined) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        try {
          reader.releaseLock();
        } catch {
          // Lock already released.
        }
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      while (!signal?.aborted) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (err) {
          if (signal?.aborted) return;
          throw err;
        }
        if (chunk.done) {
          doneReading = true;
          break;
        }
        for (const frame of parser.push(chunk.value)) {
          if (frame.event === "snapshot") {
            const snap = parseSnapshotData(frame.data);
            if (snap !== undefined) {
              yield snap;
              if (signal?.aborted) return;
            }
          }
        }
      }
      if (doneReading && !signal?.aborted) {
        for (const frame of parser.flush()) {
          if (frame.event === "snapshot") {
            const snap = parseSnapshotData(frame.data);
            if (snap !== undefined) {
              yield snap;
              if (signal?.aborted) return;
            }
          }
        }
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (!doneReading) await reader.cancel().catch(() => {});
      try {
        reader.releaseLock();
      } catch {
        // Lock already released.
      }
    }
  }

  async function snapshot(signal?: AbortSignal): Promise<SystemSnapshot> {
    if (opts?.snapshotEndpoint !== undefined) {
      return fetchSnapshotWith(getFetch(), opts.snapshotEndpoint, {
        method: "GET",
        ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
        ...(opts.credentials !== undefined ? { credentials: opts.credentials } : {}),
        ...(signal !== undefined ? { signal } : {}),
      });
    }

    const ac = new AbortController();
    const forwardAbort = (): void => ac.abort(signal?.reason);
    if (signal !== undefined) {
      if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
      signal.addEventListener("abort", forwardAbort, { once: true });
    }
    try {
      for await (const snap of stream(ac.signal)) {
        ac.abort();
        return snap;
      }
      if (signal?.aborted) {
        throw signal.reason ?? new DOMException("Aborted", "AbortError");
      }
      throw new Error("System telemetry stream closed before emitting a snapshot");
    } finally {
      signal?.removeEventListener("abort", forwardAbort);
    }
  }

  return { snapshot, stream };
}
