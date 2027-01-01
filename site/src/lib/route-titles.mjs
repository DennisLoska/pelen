// @ts-check

export const HOME_TITLE = "pelen · Open-source TypeScript kit for AI apps";
export const NOT_FOUND_TITLE = "Not found · pelen";

export const DOC_PAGE_TITLES = Object.freeze({
  "/getting-started": "Getting started",
  "/why-pelen": "Why Pelen",
  "/architecture": "Architecture",
  "/recipes": "Recipes",
  "/server": "Server",
  "/runtimes": "Runtimes",
  "/themes": "Themes",
  "/icons": "Icons",
  "/ai": "AI router",
  "/agents": "Agents & tools",
  "/chat": "Chat",
  "/system": "System telemetry",
  "/eval": "Evaluation Lab",
  "/media": "Media metadata",
  "/rpc": "RPC (tRPC + Zod)",
  "/testing": "Testing kit",
  "/components": "Components",
  "/skills": "Agent skills",
  "/api": "API reference",
});

/**
 * @param {string} path
 * @param {{ components: ReadonlyArray<{ slug: string; name: string }>; apiPages: ReadonlyArray<{ slug: string; specifier: string }> }} registry
 * @returns {string}
 */
export function resolveRouteTitle(path, { components, apiPages }) {
  if (path === "/") return HOME_TITLE;
  if (Object.hasOwn(DOC_PAGE_TITLES, path)) {
    return `${DOC_PAGE_TITLES[/** @type {keyof typeof DOC_PAGE_TITLES} */ (path)]} · pelen`;
  }
  const component = components.find((entry) => `/components/${entry.slug}` === path);
  if (component) return `${component.name} · pelen`;
  const page = apiPages.find((entry) => `/api/${entry.slug}` === path);
  if (page) return `${page.specifier} · API reference · pelen`;
  return NOT_FOUND_TITLE;
}
