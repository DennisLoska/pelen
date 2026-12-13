import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export type { ClassValue };

/**
 * Joins conditional class values (via `clsx`) and resolves conflicting
 * Tailwind utilities so the last one wins (via `tailwind-merge`).
 *
 * @param inputs - Class values: strings, arrays, objects of `class: condition` pairs, or falsy values (skipped).
 * @returns The merged class string.
 * @example
 * ```ts
 * import { cn } from "@pelen/kit/ui";
 *
 * declare const active: boolean;
 *
 * const classes = cn("px-2 py-1", active && "bg-accent", { "opacity-50": !active }, "px-4");
 * // "px-2" is dropped because the later "px-4" wins.
 * ```
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
