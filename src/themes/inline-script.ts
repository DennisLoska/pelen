import type { ThemePreference } from "./palettes.js";

export interface ThemeInlineScriptOptions {
  storageKey?: string;
  legacyKeys?: readonly string[];
  defaultPreference?: ThemePreference;
}

const safeJson = (v: unknown): string =>
  JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

export function themeInlineScript(opts: ThemeInlineScriptOptions = {}): string {
  const k = safeJson([opts.storageKey ?? "pelen-theme", ...(opts.legacyKeys ?? [])]);
  const d = safeJson(opts.defaultPreference ?? "system");
  return `(function(){try{var e=document.documentElement,s=localStorage,k=${k},t=["tokyo-night","rose-pine","light","system"],v,i=0,r;for(;!v&&i<k.length;i++){r=s.getItem(k[i]);if(r==="dark")r="tokyo-night";if(t.indexOf(r)>=0)v=r}if(!v)v=${d};if(v==="system")v=matchMedia("(prefers-color-scheme: dark)").matches?"tokyo-night":"light";var x=v!=="light";e.setAttribute("data-theme",v);e.classList.toggle("dark",x);e.style.colorScheme=x?"dark":"light"}catch(_){}})()`;
}

export const THEME_INLINE_SCRIPT = themeInlineScript();
