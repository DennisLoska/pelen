/** Maximum length of an explicit Chat Session title, in UTF-16 code units. */
export const MAX_CHAT_SESSION_TITLE_CHARS = 200;

/**
 * Normalizes a user-supplied Chat Session title to a single trimmed line.
 *
 * Runs of whitespace and control characters collapse to one space.
 *
 * @param value - Raw title text.
 * @returns The normalized title, or `null` when it is empty or longer than
 * {@link MAX_CHAT_SESSION_TITLE_CHARS}. Titles are never truncated.
 * @example
 * ```ts
 * import { normalizeChatSessionTitle } from "@pelen/kit/chat";
 *
 * normalizeChatSessionTitle("  Launch   plan "); // "Launch plan"
 * normalizeChatSessionTitle("   "); // null
 * ```
 */
export function normalizeChatSessionTitle(value: string): string | null {
  const title = value.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return title.length > 0 && title.length <= MAX_CHAT_SESSION_TITLE_CHARS ? title : null;
}
