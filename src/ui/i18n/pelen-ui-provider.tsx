import { createContext, createMemo, useContext, type JSX } from "solid-js";
import { PELEN_UI_MESSAGES_EN } from "./en.js";
import { getPelenUiMessages, mergePelenUiMessages } from "./merge.js";
import type { PelenUiContextValue, PelenUiMessages, PelenUiProviderProps } from "./types.js";

const DEFAULT_CONTEXT: PelenUiContextValue = Object.freeze({
  locale: () => "en",
  formatLocale: () => undefined,
  messages: () => PELEN_UI_MESSAGES_EN,
});

const PelenUiContext = createContext<PelenUiContextValue | undefined>(undefined);

/**
 * Supplies reactive locale and UI message overrides to every descendant `@pelen/kit/ui` component.
 *
 * Built-in English (`"en"`) and German (`"de"`) dictionaries are bundled out of the box, and any
 * other BCP-47 locale can be layered via `messages`. Switching `locale` or `messages` updates all
 * mounted components live without remounting. Nested providers inherit the parent locale unless
 * they pass an explicit `locale` prop.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { LanguagePicker, PelenUiProvider, ThemeSwitcher } from "@pelen/kit/ui";
 *
 * export function LocalizedToolbar() {
 *   const [locale, setLocale] = createSignal("de");
 *   return (
 *     <PelenUiProvider locale={locale()}>
 *       <LanguagePicker value={locale()} onChange={setLocale} />
 *       <ThemeSwitcher />
 *     </PelenUiProvider>
 *   );
 * }
 * ```
 */
export function PelenUiProvider(props: PelenUiProviderProps): JSX.Element {
  const parent = useContext(PelenUiContext);

  const locale = createMemo<string>(() => {
    const explicit = props.locale?.trim();
    if (explicit) return explicit;
    return parent ? parent.locale() : "en";
  });

  const formatLocale = createMemo<string | undefined>(() => {
    const explicit = props.locale?.trim();
    if (explicit) return explicit;
    return parent?.formatLocale();
  });

  const messages = createMemo<PelenUiMessages>(() => {
    const explicit = props.locale?.trim();
    if (explicit) {
      return getPelenUiMessages(explicit, props.messages);
    }
    const base = parent ? parent.messages() : PELEN_UI_MESSAGES_EN;
    return mergePelenUiMessages(base, props.messages);
  });

  const value: PelenUiContextValue = {
    locale,
    formatLocale,
    messages,
  };

  return <PelenUiContext.Provider value={value}>{props.children}</PelenUiContext.Provider>;
}

/**
 * Reads the nearest reactive UI localization context from {@link PelenUiProvider}.
 *
 * Outside a {@link PelenUiProvider}, returns the default English (`"en"`) dictionary and an
 * `undefined` `formatLocale` so existing components remain backwards compatible without a provider.
 *
 * @returns Reactive getters for the active locale, `Intl` format locale, and message catalog.
 * @example
 * ```tsx
 * import { usePelenUi } from "@pelen/kit/ui";
 *
 * export function LocaleBadge() {
 *   const ui = usePelenUi();
 *   return <span>{ui.locale()}: {ui.messages().theme.theme}</span>;
 * }
 * ```
 */
export function usePelenUi(): PelenUiContextValue {
  return useContext(PelenUiContext) ?? DEFAULT_CONTEXT;
}
