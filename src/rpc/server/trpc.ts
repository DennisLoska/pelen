import { initTRPC, StandardSchemaV1Error, type TRPC_ERROR_CODE_KEY } from "@trpc/server";
import { ZodError } from "zod";

export interface SanitizedZodIssue {
  code: string;
  path: (string | number)[];
  message: string;
}

export interface SanitizedZodError {
  issues: SanitizedZodIssue[];
}

export interface PelenTrpcErrorData {
  code: TRPC_ERROR_CODE_KEY;
  httpStatus: number;
  path?: string;
  zodError?: SanitizedZodError;
}

const MAX_SAFE_MESSAGE_LEN = 500;

const SAFE_DEFAULT_MESSAGES: Readonly<Partial<Record<TRPC_ERROR_CODE_KEY, string>>> = {
  BAD_REQUEST: "Invalid request.",
  UNAUTHORIZED: "Unauthorized.",
  FORBIDDEN: "Forbidden.",
  NOT_FOUND: "Resource not found.",
  METHOD_NOT_SUPPORTED: "Method not supported.",
  TIMEOUT: "Request timed out.",
  CONFLICT: "Request conflict.",
  PRECONDITION_FAILED: "Precondition failed.",
  PAYLOAD_TOO_LARGE: "Request payload too large.",
  UNPROCESSABLE_CONTENT: "Unprocessable request.",
  TOO_MANY_REQUESTS: "Too many requests.",
  CLIENT_CLOSED_REQUEST: "Client closed request.",
  SERVICE_UNAVAILABLE: "Service temporarily unavailable.",
  INTERNAL_SERVER_ERROR: "Internal server error.",
};

function sanitizePath(path: readonly PropertyKey[] | undefined): (string | number)[] {
  if (!Array.isArray(path)) {
    return [];
  }
  return path.map((segment) => (typeof segment === "symbol" ? String(segment) : segment));
}

function extractZodError(cause: unknown): SanitizedZodError | null {
  if (cause instanceof ZodError) {
    return {
      issues: cause.issues.map((issue) => ({
        code: String(issue.code),
        path: sanitizePath(issue.path),
        message: issue.message.slice(0, MAX_SAFE_MESSAGE_LEN),
      })),
    };
  }
  if (cause instanceof StandardSchemaV1Error) {
    return {
      issues: cause.issues.map((issue) => ({
        code: "custom",
        path: sanitizePath(
          issue.path?.map((entry) =>
            typeof entry === "object" && entry !== null && "key" in entry ? entry.key : entry,
          ),
        ),
        message: issue.message.slice(0, MAX_SAFE_MESSAGE_LEN),
      })),
    };
  }
  return null;
}

function resolveSafeMessage(
  code: TRPC_ERROR_CODE_KEY,
  rawMessage: string,
  cause: unknown,
  hasZodError: boolean,
): string {
  const fallback = SAFE_DEFAULT_MESSAGES[code] ?? "Request failed.";
  if (code === "INTERNAL_SERVER_ERROR") {
    return SAFE_DEFAULT_MESSAGES.INTERNAL_SERVER_ERROR!;
  }
  if (code === "BAD_REQUEST" && hasZodError) {
    return "Invalid request input.";
  }
  if (cause instanceof Error && rawMessage === cause.message) {
    return fallback;
  }
  const trimmed = rawMessage.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  return trimmed.slice(0, MAX_SAFE_MESSAGE_LEN);
}

export type PelenTrpcContext<Ctx extends object | undefined> = Ctx extends object
  ? Ctx
  : Record<string, unknown>;

const defaultEmptyContexts = new WeakSet<object>();

/**
 * Internal helper creating a clean empty `{}` default tRPC context object that can be
 * distinguished from caller-provided object contexts by Pelen's `Ctx = undefined` service bridges.
 */
export function createDefaultTrpcContext(): Record<string, unknown> {
  const ctx: Record<string, unknown> = {};
  defaultEmptyContexts.add(ctx);
  return ctx;
}

/**
 * Internal helper forwarding caller-supplied contexts verbatim while passing `undefined` to
 * `Ctx = undefined` services when the fetch handler synthesized an empty default `{}` context.
 */
export function resolveServiceContext<Ctx>(ctx: unknown): Ctx {
  if (typeof ctx === "object" && ctx !== null && defaultEmptyContexts.has(ctx)) {
    return undefined as Ctx;
  }
  return ctx as Ctx;
}

/**
 * Creates a tRPC v11 root instance configured with Pelen's sanitized error formatter:
 * - Exposes structured Zod validation issues ONLY on `BAD_REQUEST`.
 * - Strips stack traces, raw provider errors, and internal exception messages.
 */
export function createPelenTrpc<Ctx extends object = Record<string, unknown>>() {
  return initTRPC.context<Ctx>().create({
    isDev: false,
    errorFormatter({ shape, error }) {
      const zodError = error.code === "BAD_REQUEST" ? extractZodError(error.cause) : null;
      const message = resolveSafeMessage(error.code, error.message, error.cause, zodError !== null);
      const data: PelenTrpcErrorData = {
        code: shape.data.code,
        httpStatus: shape.data.httpStatus,
        ...(shape.data.path !== undefined ? { path: shape.data.path } : {}),
        ...(zodError !== null ? { zodError } : {}),
      };

      return {
        code: shape.code,
        message,
        data,
      };
    },
  });
}

export type PelenTrpcInstance<Ctx extends object = Record<string, unknown>> = ReturnType<
  typeof createPelenTrpc<Ctx>
>;
