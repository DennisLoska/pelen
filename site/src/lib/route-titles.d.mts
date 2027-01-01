export declare const HOME_TITLE: string;
export declare const NOT_FOUND_TITLE: string;

export declare const DOC_PAGE_TITLES: Readonly<{
  "/getting-started": string;
  "/why-pelen": string;
  "/architecture": string;
  "/recipes": string;
  "/server": string;
  "/runtimes": string;
  "/themes": string;
  "/icons": string;
  "/ai": string;
  "/agents": string;
  "/chat": string;
  "/system": string;
  "/eval": string;
  "/media": string;
  "/rpc": string;
  "/testing": string;
  "/components": string;
  "/skills": string;
  "/api": string;
}>;

export interface RouteTitleRegistry {
  components: ReadonlyArray<{ slug: string; name: string }>;
  apiPages: ReadonlyArray<{ slug: string; specifier: string }>;
}

export function resolveRouteTitle(path: string, registry: RouteTitleRegistry): string;
