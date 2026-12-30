import { PELEN_UI_MESSAGES_DE } from "./de.js";
import { PELEN_UI_MESSAGES_EN } from "./en.js";
import type {
  PelenUiBuiltInLocale,
  PelenUiLocale,
  PelenUiMessages,
  PelenUiMessagesOverrides,
} from "./types.js";

const BUILT_IN_DICTIONARIES: Readonly<Record<PelenUiBuiltInLocale, PelenUiMessages>> =
  Object.freeze({
    en: PELEN_UI_MESSAGES_EN,
    de: PELEN_UI_MESSAGES_DE,
  });

/** Normalizes a BCP-47 locale tag to its matching built-in dictionary key (`"en"` or `"de"`). */
export function resolveBuiltInLocale(locale: string | undefined): PelenUiBuiltInLocale {
  const normalized = locale?.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return "en";
  const primary = normalized.split("-")[0];
  if (primary === "de") return "de";
  return "en";
}

function mergeSection<T extends object>(base: T, override: Partial<T> | undefined): T {
  if (!override) return base;
  let changed = false;
  const next = { ...base };
  for (const key of Object.keys(override) as Array<keyof T>) {
    const value = override[key];
    if (value !== undefined && value !== base[key]) {
      next[key] = value as T[keyof T];
      changed = true;
    }
  }
  return changed ? next : base;
}

/** Merges partial section overrides onto a base {@link PelenUiMessages} dictionary. */
export function mergePelenUiMessages(
  base: PelenUiMessages,
  overrides: PelenUiMessagesOverrides | undefined,
): PelenUiMessages {
  if (!overrides) return base;
  return {
    primitives: mergeSection(base.primitives, overrides.primitives),
    theme: mergeSection(base.theme, overrides.theme),
    shell: mergeSection(base.shell, overrides.shell),
    chat: mergeSection(base.chat, overrides.chat),
    chatSettings: mergeSection(base.chatSettings, overrides.chatSettings),
    aiSettings: mergeSection(base.aiSettings, overrides.aiSettings),
    aiCapabilities: mergeSection(base.aiCapabilities, overrides.aiCapabilities),
    voice: mergeSection(base.voice, overrides.voice),
    usage: mergeSection(base.usage, overrides.usage),
    code: mergeSection(base.code, overrides.code),
    data: mergeSection(base.data, overrides.data),
    media: mergeSection(base.media, overrides.media),
    system: mergeSection(base.system, overrides.system),
    eval: mergeSection(base.eval, overrides.eval),
  };
}

/**
 * Resolves the built-in {@link PelenUiMessages} dictionary for `locale` and applies optional partial overrides.
 *
 * Regional tags such as `"de-DE"` or `"de-AT"` inherit the `"de"` dictionary; unknown locales
 * fall back to `"en"` so missing override keys remain populated.
 *
 * @param locale - BCP-47 locale tag (`"en"`, `"de"`, `"de-DE"`, `"fr"`, etc.). Defaults to `"en"`.
 * @param overrides - Optional partial message overrides merged onto the resolved dictionary.
 * @returns Complete UI message catalog.
 * @example
 * ```ts
 * import { getPelenUiMessages } from "@pelen/kit/ui";
 *
 * const messages = getPelenUiMessages("de-DE", {
 *   chat: { assistantTitle: "KI-Helfer" },
 * });
 * ```
 */
export function getPelenUiMessages(
  locale?: PelenUiLocale,
  overrides?: PelenUiMessagesOverrides,
): PelenUiMessages {
  const base = BUILT_IN_DICTIONARIES[resolveBuiltInLocale(locale)];
  return mergePelenUiMessages(base, overrides);
}
