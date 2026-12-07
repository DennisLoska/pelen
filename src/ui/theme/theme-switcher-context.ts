import { createContext } from "solid-js";
import type { ThemeSwitcherMode } from "./theme-switcher.js";

/** @internal Presentation mode inherited by `<ThemeSwitcher />` when rendered inside `<AppShell>` footer slots. */
export const ThemeSwitcherModeContext = createContext<ThemeSwitcherMode | undefined>(undefined);
