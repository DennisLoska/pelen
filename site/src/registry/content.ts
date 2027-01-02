import type { ApiJson, ApiProp, ComponentEntry } from "../../../scripts/lib/site-docs.mjs";
import componentsData from "../../content/components.json" with { type: "json" };

export type { ApiJson, ApiProp, ComponentEntry };

/** Every documented `@pelen/kit/ui` component, in navigation order. */
export const components = componentsData as ComponentEntry[];

// `site/generated/api.json` is written by `scripts/extract-api.mjs` before `vite` runs and is
// gitignored. A glob import keeps `tsc` green on a fresh checkout where the file does not exist yet.
const apiModules = import.meta.glob<{ default: ApiJson }>("../../generated/api.json", { eager: true });

/** Props tables extracted from the TypeScript source, keyed by interface name. */
export const api: ApiJson = Object.values(apiModules)[0]?.default ?? {};

export const CATEGORIES = [
  { id: "primitives", label: "Primitives", description: "Buttons, inputs, overlays, feedback, code blocks, tables, and sequences." },
  { id: "media", label: "Media", description: "Waveform audio player, lightbox image viewer, media cards, and asset grids." },
  { id: "layout", label: "Layout", description: "Stacks, grids, dividers, application shell, navigation, headers, and theme switching." },
  { id: "chat", label: "Chat", description: "Streaming chat surfaces: composer, thread, activity indicator, panel, launcher, and sidebar." },
  { id: "ai", label: "AI Settings", description: "Composable blocks for models, fallback order, providers and usage." },
  { id: "system", label: "System Telemetry", description: "Live hardware status strip and CPU, GPU, RAM, and disk cards." },
  { id: "eval", label: "Evaluation Lab", description: "Multimodal evaluation workspace, dataset curation, live runs, baseline comparison, and human review." },
  { id: "api", label: "API & Context", description: "Shared API base URL context and endpoint helpers for pelen UI controllers." },
] as const satisfies readonly { id: ComponentEntry["category"]; label: string; description: string }[];

export function findComponent(slug: string): ComponentEntry | undefined {
  return components.find((component) => component.slug === slug);
}

export function propsFor(entry: ComponentEntry): ApiProp[] {
  return api[entry.propsInterface]?.props ?? [];
}
