import type {
  InputGuardrail,
  OutputGuardrail,
  StreamingTextTransform,
  ToolGuardrail,
} from "./guardrails.js";

const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const API_KEY_RE =
  /\b(?:sk|pk|rk|ak|ghp|gho|ghu|ghs|ghr|glpat|xox[baprs]|AIza)[-_A-Za-z0-9]{10,}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CREDIT_CARD_RE =
  /\b(?:\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}|\d{4}[ -]\d{6}[ -]\d{5}|\d{13,19})\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const PHONE_RE = /(?<![A-Za-z0-9])(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/g;

const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>/gi;
const THINK_UNCLOSED_RE = /<think>[\s\S]*$/i;
const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";
const THINK_OPEN_RE = /<think>/i;
const THINK_CLOSE_RE = /<\/think>/i;

/** Blocks text exceeding `maxChars` characters. */
export function maxLengthGuardrail(maxChars: number): InputGuardrail {
  if (!Number.isInteger(maxChars) || maxChars < 0) {
    throw new RangeError("maxLengthGuardrail requires a non-negative integer maxChars.");
  }
  return {
    name: "max-length",
    check(input) {
      if (input.length > maxChars) {
        return {
          action: "block",
          reason: `Message exceeds maximum length of ${maxChars} characters.`,
        };
      }
      return { action: "allow" };
    },
  };
}

/**
 * Redacts common PII and secret formats (emails, phone numbers, SSNs, credit cards, API keys, and
 * Bearer tokens) via a `transform` verdict.
 */
export function piiRedactGuardrail(): InputGuardrail {
  return {
    name: "pii-redact",
    check(input) {
      const redacted = input
        .replace(BEARER_TOKEN_RE, "Bearer [REDACTED_TOKEN]")
        .replace(API_KEY_RE, "[REDACTED_KEY]")
        .replace(EMAIL_RE, "[REDACTED_EMAIL]")
        .replace(CREDIT_CARD_RE, "[REDACTED_CARD]")
        .replace(SSN_RE, "[REDACTED_SSN]")
        .replace(PHONE_RE, "[REDACTED_PHONE]");
      if (redacted !== input) {
        return { action: "transform", value: redacted, reason: "pii-redacted" };
      }
      return { action: "allow" };
    },
  };
}

function normalizePattern(pattern: RegExp | string): RegExp {
  if (typeof pattern === "string") {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(escaped, "i");
  }
  const flags = pattern.flags.replace(/[gy]/g, "");
  return new RegExp(pattern.source, flags);
}

/** Blocks text matching any disallowed pattern. */
export function blockedPatternsGuardrail(
  patterns: readonly (RegExp | string)[],
  reason = "Message contains disallowed content.",
): InputGuardrail {
  const compiled = patterns.map(normalizePattern);
  return {
    name: "blocked-patterns",
    check(input) {
      for (const re of compiled) {
        if (re.test(input)) {
          return { action: "block", reason };
        }
      }
      return { action: "allow" };
    },
  };
}

/** Blocks execution of any tool whose name is not in `allowed`. */
export function toolAllowlistGuardrail(allowed: readonly string[]): ToolGuardrail {
  const allowedSet = new Set(allowed);
  return {
    name: "tool-allowlist",
    phase: "before",
    check(input) {
      if (input.phase === "after") {
        return { action: "allow" };
      }
      if (!allowedSet.has(input.name)) {
        return { action: "block", reason: `Tool "${input.name}" is not allowed.` };
      }
      return { action: "allow" };
    },
  };
}

function stringifyToolResult(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return String(value);
  }
}

/** Caps serialized tool output to at most `maxChars` characters via a `transform` verdict. */
export function toolOutputCapGuardrail(maxChars: number): ToolGuardrail {
  if (!Number.isInteger(maxChars) || maxChars < 0) {
    throw new RangeError("toolOutputCapGuardrail requires a non-negative integer maxChars.");
  }
  return {
    name: "tool-output-cap",
    phase: "after",
    check(input) {
      if (input.phase === "before" || input.result === undefined) {
        return { action: "allow" };
      }
      const serialized = stringifyToolResult(input.result);
      if (serialized.length <= maxChars) {
        return { action: "allow" };
      }
      const capped = maxChars === 0 ? "" : `${serialized.slice(0, maxChars - 1)}…`;
      return {
        action: "transform",
        value: { ...input, result: capped },
        reason: "tool-output-capped",
      };
    },
  };
}

function asciiEqualsIgnoreCase(text: string, start: number, lowerTag: string, len: number): boolean {
  for (let i = 0; i < len; i += 1) {
    let code = text.charCodeAt(start + i);
    if (code >= 65 && code <= 90) {
      code += 32;
    }
    if (code !== lowerTag.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function trailingPartialPrefixLength(text: string, lowerTag: string): number {
  const maxCheck = Math.min(text.length, lowerTag.length - 1);
  for (let len = maxCheck; len >= 1; len -= 1) {
    if (asciiEqualsIgnoreCase(text, text.length - len, lowerTag, len)) {
      return len;
    }
  }
  return 0;
}

function createThinkTagStreamTransform(): StreamingTextTransform {
  let inThink = false;
  let pending = "";

  return {
    push(chunk: string): string {
      if (chunk.length === 0) {
        return "";
      }
      let buf = pending + chunk;
      pending = "";
      let emitted = "";

      while (buf.length > 0) {
        if (!inThink) {
          const openMatch = THINK_OPEN_RE.exec(buf);
          if (openMatch !== null) {
            emitted += buf.slice(0, openMatch.index);
            buf = buf.slice(openMatch.index + openMatch[0].length);
            inThink = true;
            continue;
          }
          const hold = trailingPartialPrefixLength(buf, THINK_OPEN);
          if (hold > 0) {
            emitted += buf.slice(0, buf.length - hold);
            pending = buf.slice(buf.length - hold);
          } else {
            emitted += buf;
          }
          break;
        }

        const closeMatch = THINK_CLOSE_RE.exec(buf);
        if (closeMatch !== null) {
          buf = buf.slice(closeMatch.index + closeMatch[0].length);
          inThink = false;
          continue;
        }
        const hold = trailingPartialPrefixLength(buf, THINK_CLOSE);
        pending = hold > 0 ? buf.slice(buf.length - hold) : "";
        break;
      }

      return emitted;
    },

    flush(): string {
      const tail = inThink ? "" : pending;
      pending = "";
      inThink = false;
      return tail;
    },
  };
}

/**
 * Strips `<think>...</think>` blocks from assistant output, both in final checks and across
 * arbitrary streaming chunk boundaries.
 */
export function stripThinkTagsGuardrail(): OutputGuardrail {
  return {
    name: "strip-think-tags",
    streamingSafe: true,
    check(output) {
      const stripped = output.replace(THINK_BLOCK_RE, "").replace(THINK_UNCLOSED_RE, "");
      if (stripped !== output) {
        return { action: "transform", value: stripped, reason: "strip-think-tags" };
      }
      return { action: "allow" };
    },
    createStreamTransform() {
      return createThinkTagStreamTransform();
    },
  };
}
