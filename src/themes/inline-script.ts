import type { ThemePreference } from "./palettes.js";

export interface ThemeInlineScriptOptions {
  storageKey?: string;
  legacyKeys?: readonly string[];
  defaultPreference?: ThemePreference;
}

export function themeInlineScript(opts: ThemeInlineScriptOptions = {}): string {
  const k = JSON.stringify(opts.storageKey ?? "pelen-theme");
  const l = JSON.stringify(opts.legacyKeys ?? []);
  const d = JSON.stringify(opts.defaultPreference ?? "system");
  return `(function(){try{var e=document.documentElement,s=localStorage,v=s.getItem(${k}),l=${l},i=0;for(;!v&&i<l.length;i++)v=s.getItem(l[i]);if(v==="dark")v="tokyo-night";if(["tokyo-night","rose-pine","light","system"].indexOf(v)<0)v=${d};if(v==="system")v=matchMedia("(prefers-color-scheme: dark)").matches?"tokyo-night":"light";var x=v!=="light";e.setAttribute("data-theme",v);e.classList.toggle("dark",x);e.style.colorScheme=x?"dark":"light"}catch(_){}})()`.replace(
    /<\//g,
    "<\\/",
  );
}

export const THEME_INLINE_SCRIPT = themeInlineScript();
