export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly rawBody: string | undefined;
  readonly signal: AbortSignal | undefined;
  readonly redirect?: RequestRedirect;
}

export type SyntheticResponse =
  | {
      readonly json: unknown;
      readonly status?: number;
      readonly headers?: Readonly<Record<string, string>>;
    }
  | {
      readonly text: string;
      readonly status?: number;
      readonly headers?: Readonly<Record<string, string>>;
    }
  | {
      readonly sse: readonly string[];
      readonly headers?: Readonly<Record<string, string>>;
    }
  | { readonly response: () => Response | Promise<Response> }
  | { readonly pending: true }
  | { readonly networkError: string };

export interface RecordingFetch {
  readonly fetch: typeof globalThis.fetch;
  readonly requests: RecordedRequest[];
  waitForRequests(count: number): Promise<void>;
  assertExhausted(): void;
}

export function sseData(payload: unknown): string {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
  return `data: ${serialized}\n\n`;
}

function parseBody(raw: string | undefined): unknown {
  if (raw === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

function recordRequest(input: RequestInfo | URL, init?: RequestInit): RecordedRequest {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const rawBody = typeof init?.body === "string" ? init.body : undefined;

  return {
    url,
    method: (init?.method ?? "GET").toUpperCase(),
    headers: Object.fromEntries(headers.entries()),
    body: parseBody(rawBody),
    rawBody,
    signal: init?.signal ?? undefined,
    ...(init?.redirect !== undefined ? { redirect: init.redirect } : {}),
  };
}

function waitForAbort(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const abort = (): void => {
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    if (signal?.aborted === true) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function buildResponse(entry: SyntheticResponse): Response {
  if ("sse" in entry) {
    return new Response(entry.sse.join(""), {
      status: 200,
      headers: { "content-type": "text/event-stream", ...entry.headers },
    });
  }
  if ("json" in entry) {
    return new Response(JSON.stringify(entry.json), {
      status: entry.status ?? 200,
      headers: { "content-type": "application/json", ...entry.headers },
    });
  }
  if ("text" in entry) {
    return new Response(entry.text, {
      status: entry.status ?? 200,
      headers: entry.headers,
    });
  }
  throw new Error("synthetic response is neither json, text, nor sse");
}

export function createRecordingFetch(responses: readonly SyntheticResponse[]): RecordingFetch {
  const queue = [...responses];
  const requests: RecordedRequest[] = [];
  const waiters = new Set<() => void>();

  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const request = recordRequest(input, init);
    requests.push(request);
    for (const notify of [...waiters]) notify();

    const entry = queue.shift();
    if (entry === undefined) {
      throw new Error(`unexpected fetch request: ${request.method} ${request.url}`);
    }
    if ("networkError" in entry) {
      throw new TypeError(entry.networkError);
    }
    if ("pending" in entry) {
      return waitForAbort(init?.signal);
    }
    if ("response" in entry) {
      return entry.response();
    }
    return buildResponse(entry);
  };

  return {
    fetch: fetchImpl,
    requests,
    waitForRequests(count: number): Promise<void> {
      return new Promise((resolve, reject) => {
        const settle = (finish: () => void): void => {
          clearTimeout(deadline);
          waiters.delete(check);
          finish();
        };
        const check = (): void => {
          if (requests.length >= count) settle(resolve);
        };
        const deadline = setTimeout(() => {
          settle(() =>
            reject(
              new Error(`timed out waiting for ${count} fetch request(s); saw ${requests.length}`),
            ),
          );
        }, 2_000);
        waiters.add(check);
        check();
      });
    },
    assertExhausted(): void {
      if (queue.length > 0) {
        throw new Error(`${queue.length} queued synthetic response(s) were never consumed`);
      }
    },
  };
}
