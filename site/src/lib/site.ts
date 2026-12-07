import { toast } from "pelen/ui";

declare global {
  /** Package version injected by `site/vite.config.ts`. */
  const __PELEN_VERSION__: string;
}

/** Vite base URL with a trailing slash, e.g. `/pelen/`. */
export const BASE_URL: string = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

/** Router base without the trailing slash, e.g. `/pelen` (empty string for `/`). */
export const ROUTER_BASE = BASE_URL.replace(/\/$/, "");

export const PELEN_VERSION = __PELEN_VERSION__;
export const GITHUB_URL = "https://github.com/DennisLoska/pelen";

/** Absolute URL path for a static file published under the site base (`docs/x.md` -> `/pelen/docs/x.md`). */
export function assetUrl(path: string): string {
  return `${BASE_URL}${path.replace(/^\/+/, "")}`;
}

/** Strips the router base from a browser pathname so nav items can match `/themes` etc. */
export function stripBase(pathname: string): string {
  if (ROUTER_BASE && (pathname === ROUTER_BASE || pathname.startsWith(`${ROUTER_BASE}/`))) {
    const rest = pathname.slice(ROUTER_BASE.length);
    return rest === "" ? "/" : rest.replace(/\/+$/, "") || "/";
  }
  return pathname.replace(/\/+$/, "") || "/";
}

/** Copies text to the clipboard and reports the outcome with a toast. */
export async function copyText(text: string, success = "Copied to clipboard"): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
    await navigator.clipboard.writeText(text);
    toast({ title: success, variant: "success", duration: 2500 });
    return true;
  } catch {
    toast({
      title: "Couldn't copy",
      description: "Your browser blocked clipboard access. Select the text and copy it manually.",
      variant: "destructive",
    });
    return false;
  }
}
