import { DEFAULT_DARK_THEME_ID } from "./defaults.js";
import { PALETTES, THEME_IDS, type ThemePreference } from "./palettes.js";

/** Options for {@link themeInlineScript}. */
export interface ThemeInlineScriptOptions {
  /** `localStorage` key holding the Theme Preference. @default "pelen-theme" */
  storageKey?: string;
  /** Older `localStorage` keys read in order when `storageKey` holds no valid value. @default [] */
  legacyKeys?: readonly string[];
  /** Theme Preference used when no stored value is valid. @default "system" */
  defaultPreference?: ThemePreference;
}

const safeJson = (v: unknown): string =>
  JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

const LIGHT_IDS = THEME_IDS.filter((id) => PALETTES[id].scheme === "light");
const DARK_IDS = THEME_IDS.filter((id) => PALETTES[id].scheme === "dark");
const THEME_TOKEN_LIST = safeJson([...LIGHT_IDS, ...DARK_IDS, "system"].join(" "));

/**
 * Builds the Pre-paint Script source that applies the Resolved Theme before first paint.
 *
 * Inline the result in a synchronous `<script>` in `<head>`, before the stylesheets, to avoid a flash
 * of the wrong Theme.
 *
 * @param opts - Storage keys and default preference; use the same values as {@link initTheme}.
 * @returns Minified JavaScript source (no `<script>` tags); `<` and `>` in the interpolated option values are
 * escaped, so they cannot close the surrounding script element.
 * @remarks
 * The returned script runs in the browser: it reads `localStorage`, evaluates `matchMedia` for `"system"`,
 * and sets `data-theme`, the `dark` class and `color-scheme` on `document.documentElement`. It maps the
 * legacy `"dark"` value to `"matte-black"`, never writes to storage (legacy keys migrate in {@link initTheme}),
 * and swallows all errors. Building the string is isomorphic and safe on the server.
 * @example
 * ```ts
 * import { themeInlineScript } from "@pelen/kit/themes";
 *
 * const script = themeInlineScript({ storageKey: "my-app-theme", legacyKeys: ["old-theme"] });
 * const head = `<head><script>${script}</script></head>`;
 * ```
 */
export function themeInlineScript(opts: ThemeInlineScriptOptions = {}): string {
  const k = safeJson([opts.storageKey ?? "pelen-theme", ...(opts.legacyKeys ?? [])]);
  const d = safeJson(opts.defaultPreference ?? "system");
  const dark = safeJson(DEFAULT_DARK_THEME_ID);
  return `(function(){try{var e=document.documentElement,s=localStorage,k=${k},t=${THEME_TOKEN_LIST}.split(" "),v,i=0,r;for(;!v&&i<k.length;i++){r=s.getItem(k[i]);if(r==="dark")r=${dark};if(t.indexOf(r)>=0)v=r}if(!v)v=${d};if(v==="system")v=matchMedia("(prefers-color-scheme: dark)").matches?${dark}:"light";var x=t.slice(${LIGHT_IDS.length}).indexOf(v)>=0;e.setAttribute("data-theme",v);e.classList.toggle("dark",x);e.style.colorScheme=x?"dark":"light"}catch(_){}})()`;
}

/** Pre-paint Script source built by {@link themeInlineScript} with default options. */
export const THEME_INLINE_SCRIPT = themeInlineScript();
