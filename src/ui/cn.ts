import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export type { ClassValue };

/**
 * Joins conditional class values (via `clsx`) and resolves conflicting
 * Tailwind utilities so the last one wins (via `tailwind-merge`).
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
