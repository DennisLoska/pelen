import { toast, type ToastOptions } from "@pelen/kit/ui";
import { createSignal, onCleanup, type Accessor } from "solid-js";

declare global {
  /** Package version injected by `site/vite.config.ts`. */
  const __PELEN_VERSION__: string;
  /** Canonical site origin injected by `site/vite.config.ts`. */
  const __PELEN_SITE_URL__: string;
}

/** Vite base URL with a trailing slash, e.g. `/`. */
export const BASE_URL: string = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

/** Router base without the trailing slash (empty string for `/`). */
export const ROUTER_BASE = BASE_URL.replace(/\/$/, "");

export const SITE_URL = (
  typeof __PELEN_SITE_URL__ === "string" ? __PELEN_SITE_URL__ : "https://pelen.dev/"
).replace(/\/+$/, "");

export const PELEN_VERSION = typeof __PELEN_VERSION__ === "string" ? __PELEN_VERSION__ : "0.0.0";
export const GITHUB_URL = "https://github.com/DennisLoska/pelen";

/** Canonical absolute URL for a site route (`/` -> `https://pelen.dev/`, `/themes` -> `https://pelen.dev/themes`). */
export function canonicalUrl(path: string): string {
  const cleanPath = path.replace(/^\/+|\/+$/g, "");
  return cleanPath === "" ? `${SITE_URL}/` : `${SITE_URL}/${cleanPath}`;
}

/** Absolute URL path for a static file published under the site base (`docs/x.md` -> `/docs/x.md`). */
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

export type ToastNotifier = (opts: ToastOptions) => unknown;

function fallbackExecCopy(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return typeof document.execCommand === "function" && document.execCommand("copy");
  } finally {
    document.body.removeChild(textarea);
  }
}

/** Copies text to the clipboard and reports the outcome with a toast. */
export async function copyText(
  text: string,
  success = "Copied to clipboard",
  notify: ToastNotifier = toast,
): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else if (!fallbackExecCopy(text)) {
      throw new Error("Clipboard API unavailable");
    }
    notify({ title: success, variant: "success", duration: 2500 });
    return true;
  } catch {
    notify({
      title: "Copy failed",
      variant: "destructive",
    });
    return false;
  }
}

export interface CopyFeedback {
  copied: Accessor<boolean>;
  copy: (text: string, success?: string, notify?: ToastNotifier) => Promise<boolean>;
  trigger: () => void;
}

/**
 * Tracks temporary "Copied" button feedback with automatic timer reset on consecutive copies,
 * timer cleanup on owner disposal, and post-disposal guards for async clipboard writes.
 */
export function createCopyFeedback(
  delayMs = 1500,
  onChange?: (copied: boolean) => void,
): CopyFeedback {
  const [copied, setCopied] = createSignal(false);
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const set = (next: boolean) => {
    setCopied(next);
    onChange?.(next);
  };

  onCleanup(() => {
    disposed = true;
    clearTimer();
  });

  const trigger = () => {
    if (disposed) return;
    clearTimer();
    set(true);
    timer = setTimeout(() => {
      timer = undefined;
      if (!disposed) set(false);
    }, delayMs);
  };

  const copy = async (
    text: string,
    success = "Copied to clipboard",
    notify: ToastNotifier = toast,
  ): Promise<boolean> => {
    const ok = await copyText(text, success, (opts) => {
      if (!disposed) notify(opts);
    });
    if (disposed || !ok) return false;
    trigger();
    return true;
  };

  return { copied, copy, trigger };
}
