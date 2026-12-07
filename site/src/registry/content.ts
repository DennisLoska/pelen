import type { ApiJson, ApiProp, ComponentEntry } from "../../../scripts/lib/site-docs.mjs";
import componentsData from "../../content/components.json";

export type { ApiJson, ApiProp, ComponentEntry };

/** Every documented `pelen/ui` component, in navigation order. */
export const components = componentsData as ComponentEntry[];

// `site/generated/api.json` is written by `scripts/extract-api.mjs` before `vite` runs and is
// gitignored. A glob import keeps `tsc` green on a fresh checkout where the file does not exist yet.
const apiModules = import.meta.glob<{ default: ApiJson }>("../../generated/api.json", { eager: true });

/** Props tables extracted from the TypeScript source, keyed by interface name. */
export const api: ApiJson = Object.values(apiModules)[0]?.default ?? {};

export const CATEGORIES = [
  { id: "primitives", label: "Primitives", description: "Buttons, inputs, overlays, feedback, and data display." },
  { id: "layout", label: "Layout", description: "Application shell, navigation, headers, and theme switching." },
  { id: "chat", label: "Chat", description: "Streaming chat surfaces: composer, thread, panel, launcher, and sidebar." },
  { id: "ai", label: "AI Settings", description: "Model picker, provider status, and the composed settings panel." },
] as const satisfies readonly { id: ComponentEntry["category"]; label: string; description: string }[];

export function findComponent(slug: string): ComponentEntry | undefined {
  return components.find((component) => component.slug === slug);
}

export function propsFor(entry: ComponentEntry): ApiProp[] {
  return api[entry.propsInterface]?.props ?? [];
}
