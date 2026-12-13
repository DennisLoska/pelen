import { batch, createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  getTheme,
  setTheme,
  subscribeTheme,
  type ThemeId,
  type ThemePreference,
} from "../../themes/index.js";

/** Reactive view of the shared `@pelen/kit/themes` runtime. */
export interface ThemeController {
  /** Current Theme Preference (`"system"` or an explicit theme id). */
  preference: Accessor<ThemePreference>;
  /** Resolved Theme actually applied to the document. */
  resolved: Accessor<ThemeId>;
  /** Persists a new Theme Preference and applies it to the document. */
  setPreference: (preference: ThemePreference) => void;
  /** Unsubscribes from the theme runtime (idempotent; also auto-run via `onCleanup` when created inside a reactive owner). */
  dispose: () => void;
}

/**
 * Wraps the framework-agnostic theme runtime (`getTheme`, `setTheme`,
 * `subscribeTheme`) in Solid signals. Cross-tab and system changes flow in
 * through the runtime subscription, which is released when the owning reactive
 * scope is disposed or when {@link ThemeController.dispose} is called.
 *
 * @returns A {@link ThemeController} bound to the shared theme runtime.
 * @remarks
 * Call it inside a component or another reactive owner so the subscription is released automatically; outside an owner, call {@link ThemeController.dispose} yourself.
 * @example
 * ```tsx
 * import { createTheme } from "@pelen/kit/ui";
 *
 * export function DarkModeToggle() {
 *   const theme = createTheme();
 *   const toggle = () => theme.setPreference(theme.resolved() === "light" ? "tokyo-night" : "light");
 *   return (
 *     <button type="button" onClick={toggle}>
 *       Theme: {theme.preference()} ({theme.resolved()})
 *     </button>
 *   );
 * }
 * ```
 */
export function createTheme(): ThemeController {
  const initial = getTheme();
  const [preference, setPreferenceSignal] = createSignal<ThemePreference>(initial.preference);
  const [resolved, setResolvedSignal] = createSignal<ThemeId>(initial.resolved);

  const unsubscribe = subscribeTheme((state) => {
    batch(() => {
      setPreferenceSignal(state.preference);
      setResolvedSignal(state.resolved);
    });
  });

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
  };

  if (getOwner()) {
    onCleanup(dispose);
  }

  return {
    preference,
    resolved,
    setPreference: (next) => setTheme(next),
    dispose,
  };
}
