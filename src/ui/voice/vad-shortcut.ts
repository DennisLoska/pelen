/**
 * Keyboard shortcut parsing, formatting, and matching for Voice Activity Detection (VAD).
 */

/** Default keyboard shortcut that toggles Voice Activity Detection. */
export const DEFAULT_VAD_SHORTCUT = "Alt+V";

/** Parsed representation of a VAD keyboard shortcut string. */
export interface ParsedVadShortcut {
  /** Whether the `Ctrl` modifier is required. */
  readonly ctrl: boolean;
  /** Whether the `Alt` / `Option` modifier is required. */
  readonly alt: boolean;
  /** Whether the `Shift` modifier is required. */
  readonly shift: boolean;
  /** Whether the `Meta` / `Cmd` modifier is required. */
  readonly meta: boolean;
  /** Normalized lowercase key name (for example `"v"`, `"space"`, `"f8"`). */
  readonly key: string;
}

const MODIFIER_KEYS = new Set(["control", "ctrl", "alt", "option", "shift", "meta", "cmd", "command", "super"]);

function normalizeKeyToken(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === " " || lower === "spacebar") return "space";
  if (lower === "esc") return "escape";
  return lower;
}

function displayKeyToken(normalizedKey: string): string {
  if (normalizedKey === "space") return "Space";
  if (normalizedKey === "escape") return "Esc";
  if (normalizedKey.length === 1) return normalizedKey.toUpperCase();
  return normalizedKey.charAt(0).toUpperCase() + normalizedKey.slice(1);
}

/**
 * Parses a human-readable shortcut string (such as `"Alt+V"` or `"Ctrl+Shift+M"`) into a
 * structured {@link ParsedVadShortcut}, or `null` when empty or invalid.
 *
 * @param shortcut - Shortcut string to parse.
 * @returns Parsed shortcut or `null` if disabled/invalid.
 * @example
 * ```ts
 * import { parseVadShortcut } from "@pelen/kit/ui";
 *
 * parseVadShortcut("Alt+V"); // { ctrl: false, alt: true, shift: false, meta: false, key: "v" }
 * ```
 */
export function parseVadShortcut(shortcut: string | null | undefined): ParsedVadShortcut | null {
  if (typeof shortcut !== "string") return null;
  const trimmed = shortcut.trim();
  if (trimmed.length === 0) return null;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let key: string | null = null;

  const tokens = trimmed.split("+").map((token) => token.trim()).filter(Boolean);
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === "ctrl" || lower === "control") {
      ctrl = true;
    } else if (lower === "alt" || lower === "option") {
      alt = true;
    } else if (lower === "shift") {
      shift = true;
    } else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "super") {
      meta = true;
    } else {
      key = normalizeKeyToken(token);
    }
  }

  if (key === null || MODIFIER_KEYS.has(key)) {
    return null;
  }

  return { ctrl, alt, shift, meta, key };
}

/**
 * Formats a {@link ParsedVadShortcut} or keyboard event into a canonical display string
 * (for example `"Alt+V"` or `"Ctrl+Shift+Space"`).
 *
 * @param shortcut - Parsed shortcut object.
 * @returns Canonical shortcut string.
 * @example
 * ```ts
 * import { formatVadShortcut, parseVadShortcut } from "@pelen/kit/ui";
 *
 * const parsed = parseVadShortcut("alt+v");
 * if (parsed) formatVadShortcut(parsed); // "Alt+V"
 * ```
 */
export function formatVadShortcut(shortcut: ParsedVadShortcut): string {
  const parts: string[] = [];
  if (shortcut.ctrl) parts.push("Ctrl");
  if (shortcut.alt) parts.push("Alt");
  if (shortcut.shift) parts.push("Shift");
  if (shortcut.meta) parts.push("Meta");
  parts.push(displayKeyToken(shortcut.key));
  return parts.join("+");
}

/**
 * Converts a `KeyboardEvent` captured during shortcut recording into a canonical shortcut string,
 * or `null` when the key press is only a modifier key.
 *
 * @param event - DOM keyboard event.
 * @returns Canonical shortcut string (such as `"Alt+V"`), or `null` for bare modifier presses.
 * @example
 * ```ts
 * import { vadShortcutFromEvent } from "@pelen/kit/ui";
 *
 * window.addEventListener("keydown", (event) => {
 *   const combo = vadShortcutFromEvent(event);
 *   if (combo) console.log(combo);
 * });
 * ```
 */
export function vadShortcutFromEvent(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">,
): string | null {
  let rawKey = event.key;
  // On macOS/Linux Alt+<letter> can emit a composed symbol in `event.key`; fall back to `code`.
  if (event.altKey && event.code) {
    if (event.code.startsWith("Key") && event.code.length === 4) {
      rawKey = event.code.slice(3);
    } else if (event.code.startsWith("Digit") && event.code.length === 6) {
      rawKey = event.code.slice(5);
    }
  }
  const normalized = normalizeKeyToken(rawKey);
  if (!normalized || MODIFIER_KEYS.has(normalized)) {
    return null;
  }
  return formatVadShortcut({
    ctrl: Boolean(event.ctrlKey),
    alt: Boolean(event.altKey),
    shift: Boolean(event.shiftKey),
    meta: Boolean(event.metaKey),
    key: normalized,
  });
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) return true;
  if (typeof el.tagName === "string") {
    const tag = el.tagName.toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  }
  return false;
}

/**
 * Checks whether a `KeyboardEvent` matches a parsed VAD shortcut.
 *
 * Shortcuts that include `Ctrl`, `Alt`, or `Meta` trigger globally even when an input has focus.
 * Unmodified shortcuts (or `Shift`-only shortcuts) are ignored while typing inside editable fields.
 *
 * @param event - DOM keyboard event.
 * @param shortcut - Shortcut string or pre-parsed {@link ParsedVadShortcut}.
 * @returns `true` if the event matches the shortcut and should toggle VAD.
 * @example
 * ```ts
 * import { matchesVadShortcut } from "@pelen/kit/ui";
 *
 * window.addEventListener("keydown", (event) => {
 *   if (matchesVadShortcut(event, "Alt+V")) event.preventDefault();
 * });
 * ```
 */
export function matchesVadShortcut(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "repeat" | "isComposing" | "target"
  >,
  shortcut: string | ParsedVadShortcut | null | undefined,
): boolean {
  if (event.repeat || event.isComposing) return false;
  const parsed = typeof shortcut === "string" || shortcut == null ? parseVadShortcut(shortcut) : shortcut;
  if (!parsed) return false;

  const hasCommandModifier = parsed.ctrl || parsed.alt || parsed.meta;
  if (!hasCommandModifier && isEditableTarget(event.target)) {
    return false;
  }

  if (
    Boolean(event.ctrlKey) !== parsed.ctrl ||
    Boolean(event.altKey) !== parsed.alt ||
    Boolean(event.shiftKey) !== parsed.shift ||
    Boolean(event.metaKey) !== parsed.meta
  ) {
    return false;
  }

  const eventKey = normalizeKeyToken(event.key);
  if (eventKey === parsed.key) {
    return true;
  }
  // Handle Alt+<letter> composed characters via physical `event.code`.
  if (parsed.alt && event.code) {
    if (event.code.startsWith("Key") && event.code.length === 4) {
      return event.code.slice(3).toLowerCase() === parsed.key;
    }
    if (event.code.startsWith("Digit") && event.code.length === 6) {
      return event.code.slice(5) === parsed.key;
    }
  }
  return false;
}
