import type { AiModelOverride } from "./protocol.js";

/** Steps a Ladder write may contain, unless it names more unique providers. */
export const MAX_LADDER_ROUTES = 64;

/** Identity of one Ladder step. */
export function routeKey({ provider, model }: AiModelOverride): string {
  return `${provider}\0${model}`;
}

/** Whether every provider and model pair appears once. */
export function hasUniqueRoutes(routes: readonly AiModelOverride[]): boolean {
  return new Set(routes.map(routeKey)).size === routes.length;
}

/** Largest accepted write. Ladders with one step per provider were never capped. */
export function maxLadderRouteCount(providerCount: number): number {
  return Math.max(MAX_LADDER_ROUTES, providerCount);
}

/** Whether a Ladder write stays within the step cap. */
export function isWithinLadderLimit(routes: readonly AiModelOverride[]): boolean {
  return routes.length <= maxLadderRouteCount(new Set(routes.map((route) => route.provider)).size);
}
