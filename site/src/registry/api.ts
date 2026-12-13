import type { ApiReferenceIndexEntry } from "../../../scripts/lib/api-reference.mjs";

export type { ApiReferenceIndexEntry };

// `site/generated/*` is written by `scripts/extract-api.mjs` before `vite` runs and is gitignored.
// Glob imports keep `tsc` green on a fresh checkout where the files do not exist yet.
const indexModules = import.meta.glob<{ default: ApiReferenceIndexEntry[] }>("../../generated/api-reference.json", { eager: true });

/** Every API reference page in `package.json#exports` order; alias entries carry `aliasOf`. */
export const apiPages: ApiReferenceIndexEntry[] = Object.values(indexModules)[0]?.default ?? [];

/** Pages with their own `/api/<slug>` route. */
export const apiRoutePages = apiPages.filter((page) => !page.aliasOf);

/** Every site path served by the API reference routes. */
export const API_PATHS: string[] = ["/api", ...apiRoutePages.map((page) => `/api/${page.slug}`)];

const markdownModules = import.meta.glob<string>("../../generated/docs/api/*.md", { query: "?raw", import: "default" });

/** Lazily loads one generated page (`index` for the overview); one chunk per page. */
export async function loadApiMarkdown(slug: string): Promise<string | undefined> {
  const load = markdownModules[`../../generated/docs/api/${slug}.md`];
  return load ? load() : undefined;
}

/** Public specifier for an API reference slug, e.g. `chat-server` → `@pelen/kit/chat/server`. */
export function apiSpecifier(slug: string): string | undefined {
  return apiPages.find((page) => page.slug === slug)?.specifier;
}
