/**
 * Machine-readable failure code carried by {@link EvalEngineError} and {@link SafeEvalError}.
 *
 * @remarks `rate_limited` and `timeout` are retryable by default; every other code is not.
 */
export type EvalErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "payload_too_large"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "internal";

/**
 * Client-safe error payload produced by {@link sanitizeEvalError} and returned by the Eval Handler.
 */
export interface SafeEvalError {
  /** Machine-readable failure code. */
  code: EvalErrorCode;
  /** HTTP status code to respond with. */
  status: number;
  /** Message that is safe to show to clients. */
  message: string;
  /** Whether the client may retry the same request. */
  retryable: boolean;
}

/**
 * Constructor options for {@link EvalEngineError}.
 */
export interface EvalEngineErrorOptions {
  /** Machine-readable failure code. */
  code: EvalErrorCode;
  /** HTTP status code to respond with. */
  status: number;
  /** Client-safe message; never include secrets or raw provider bodies. */
  message: string;
  /**
   * Whether the client may retry the same request.
   *
   * @default undefined — `true` for `rate_limited` and `timeout`, otherwise `false`.
   */
  retryable?: boolean;
  /**
   * Underlying error kept as the standard `Error.cause` for server-side logging.
   *
   * @default undefined — no cause is attached.
   */
  cause?: unknown;
}

const DEFAULT_INTERNAL_ERROR: Readonly<SafeEvalError> = Object.freeze({
  code: "internal",
  status: 500,
  message: "Evaluation request failed.",
  retryable: false,
});

/**
 * Client-safe evaluation error with an explicit HTTP status, machine-readable code and retryability flag.
 *
 * @remarks Only construct it with messages that are safe to surface to clients: {@link sanitizeEvalError} and the Eval Handler forward `message` verbatim.
 */
export class EvalEngineError extends Error {
  /** Machine-readable failure code. */
  readonly code: EvalErrorCode;
  /** HTTP status code to respond with. */
  readonly status: number;
  /** Whether the client may retry the same request. */
  readonly retryable: boolean;

  /**
   * Creates an error from its code, status and client-safe message.
   *
   * @param options - Code, status, message, optional retryability and cause.
   */
  constructor(options: EvalEngineErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "EvalEngineError";
    this.code = options.code;
    this.status = options.status;
    this.retryable =
      options.retryable ?? (options.code === "rate_limited" || options.code === "timeout");
  }
}

/**
 * Maps any thrown value to a client-safe evaluation error payload.
 *
 * @param err - Any caught value.
 * @returns The fields of an {@link EvalEngineError} verbatim, or a generic `internal` 500 payload for every other value.
 * @remarks Unknown and upstream errors are masked so API keys, Bearer tokens, raw provider bodies and stack traces never reach clients.
 * @example
 * ```ts
 * import { sanitizeEvalError } from "@pelen/kit/eval/server";
 *
 * async function handle(work: () => Promise<Response>): Promise<Response> {
 *   try {
 *     return await work();
 *   } catch (err) {
 *     const safe = sanitizeEvalError(err);
 *     return Response.json({ error: safe }, { status: safe.status });
 *   }
 * }
 * ```
 */
export function sanitizeEvalError(err: unknown): SafeEvalError {
  if (err instanceof EvalEngineError) {
    return {
      code: err.code,
      status: err.status,
      message: err.message,
      retryable: err.retryable,
    };
  }

  return {
    code: DEFAULT_INTERNAL_ERROR.code,
    status: DEFAULT_INTERNAL_ERROR.status,
    message: DEFAULT_INTERNAL_ERROR.message,
    retryable: DEFAULT_INTERNAL_ERROR.retryable,
  };
}
