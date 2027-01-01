/** Values that are secrets by their shape alone. */
const TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{12,}/g,
  /\bAIza[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
];

/** Values that are only likely secrets because of the text before them. */
const CREDENTIAL_PATTERNS: readonly [RegExp, string][] = [
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]"],
  [
    /\b((?:api[_-]?key|access[_-]?token|secret[_-]?key|password)\s*[:=]\s*["']?)[^\s"',;]{8,}(["']?)/gi,
    "$1[REDACTED]$2",
  ],
];

/** Whether the text contains a value shaped like an API key, token or private key. */
export function containsSecretToken(text: string): boolean {
  return TOKEN_PATTERNS.some((pattern) => text.search(pattern) !== -1);
}

/**
 * Redacts API keys, Bearer tokens, JWTs and common credential assignments from text before it reaches an AI Copilot.
 *
 * @param text - Text that may contain secrets, such as a target output excerpt.
 * @returns The text with Anthropic, OpenAI, Google, GitHub and AWS keys, private key headers, JWTs, Bearer tokens and `api_key=`-style values replaced by `[REDACTED]`.
 * @remarks Pattern-based and best-effort: it never replaces keeping secrets out of datasets and outputs.
 * @example
 * ```ts
 * import { redactEvalSecrets } from "@pelen/kit/eval/server";
 *
 * const safe = redactEvalSecrets("curl -H 'Authorization: Bearer abc.def.ghi.jkl'");
 * // "curl -H 'Authorization: Bearer [REDACTED]'"
 * ```
 */
export function redactEvalSecrets(text: string): string {
  let sanitized = text;
  for (const pattern of TOKEN_PATTERNS) {
    sanitized = sanitized.replace(pattern, "[REDACTED]");
  }
  for (const [pattern, replacement] of CREDENTIAL_PATTERNS) {
    sanitized = sanitized.replace(pattern, replacement);
  }
  return sanitized;
}
