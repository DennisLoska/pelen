/**
 * Formats an ISO Cooldown timestamp as local `HH:MM`, falling back to the raw string if invalid.
 *
 * @param iso - ISO 8601 timestamp, such as a provider's `cooldownUntil`.
 * @param locale - Optional BCP-47 locale tag passed to `Intl.DateTimeFormat`; defaults to the runtime locale.
 * @returns The local hour and minute in the requested or runtime locale, or `iso` unchanged when it does not parse.
 * @example
 * ```ts
 * import { formatCooldownTime } from "@pelen/kit/ui";
 *
 * formatCooldownTime("2026-12-10T14:30:00Z", "de"); // "14:30" (in UTC)
 * formatCooldownTime("soon"); // "soon"
 * ```
 */
export function formatCooldownTime(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }
}
