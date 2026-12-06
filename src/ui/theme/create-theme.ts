import { batch, createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  getTheme,
  setTheme,
  subscribeTheme,
  type ThemeId,
  type ThemePreference,
} from "../../themes/index.js";

/** Reactive view of the shared `pelen/themes` runtime. */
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
