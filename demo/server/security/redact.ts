export interface Redactor {
  redact(text: string): string;
  redactUnknown<T>(value: T): T;
  logInfo(msg: string): void;
  logError(scope: string, err: unknown): void;
}

const REDACTED = "[redacted]";
const SECRET_ENV_NAME_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH(?!OR))/i;

const KEY_SHAPE_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, REDACTED],
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[^\r\n]*/g, REDACTED],
  [/\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{16,}\b/g, REDACTED],
  [/\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, REDACTED],
  [/(?<![A-Za-z0-9_-])xoxb-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/(\bBearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, `$1${REDACTED}`],
];

function collectSecretValues(env: Record<string, string | undefined>): string[] {
  const values = new Set<string>();
  for (const [name, raw] of Object.entries(env)) {
    if (!SECRET_ENV_NAME_RE.test(name) || typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length >= 8) values.add(trimmed);
    if (raw !== trimmed && raw.length >= 8) values.add(raw);
  }
  return [...values].sort((a, b) => b.length - a.length);
}

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function createRedactor(env: Record<string, string | undefined> = process.env): Redactor {
  const secretValues = collectSecretValues(env);

  function redact(text: string): string {
    let out = text;
    for (const secret of secretValues) {
      if (out.includes(secret)) {
        out = out.replaceAll(secret, REDACTED);
      }
    }
    for (const [pattern, replacement] of KEY_SHAPE_PATTERNS) {
      out = out.replace(pattern, replacement);
    }
    return out;
  }

  function scrubValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
    if (typeof value === "string") return redact(value);
    if (value === null || typeof value !== "object") return value;
    if (seen.has(value)) return seen.get(value);

    if (value instanceof Error) {
      const scrubbed = new Error(redact(value.message));
      scrubbed.name = redact(value.name);
      scrubbed.stack = undefined;
      seen.set(value, scrubbed);
      return scrubbed;
    }

    if (Array.isArray(value)) {
      const out: unknown[] = [];
      seen.set(value, out);
      for (const item of value) {
        out.push(scrubValue(item, seen));
      }
      return out;
    }

    if (isPlainObject(value)) {
      const out: Record<string, unknown> = {};
      seen.set(value, out);
      for (const [k, v] of Object.entries(value)) {
        out[k] = scrubValue(v, seen);
      }
      return out;
    }

    return value;
  }

  function redactUnknown<T>(value: T): T {
    return scrubValue(value, new WeakMap()) as T;
  }

  function logInfo(msg: string): void {
    console.info(redact(msg));
  }

  function logError(scope: string, err: unknown): void {
    const detail =
      err instanceof Error
        ? `${err.name}: ${err.message}`
        : typeof err === "string"
          ? err
          : "unknown error";
    console.error(`[${redact(scope)}] ${redact(detail)}`);
  }

  return { redact, redactUnknown, logInfo, logError };
}
