import type { AiCapabilityModel, AiLadderState, AiModelOverride } from "../../chat/index.js";
import { routeKey } from "./merge-models.js";

/** Steps the server currently follows: a valid saved ladder, else the deployment ladder. */
export function activeSteps(ladder: AiLadderState): readonly AiModelOverride[] {
  return ladder.invalid ? ladder.deployment : (ladder.saved ?? ladder.deployment);
}

/**
 * Builds the ladder that serves `route` first. A model that already is a step moves to the front, so
 * no step is lost; any other model replaces the first step.
 */
export function withFirstStep(
  steps: readonly AiModelOverride[],
  route: AiModelOverride,
): AiModelOverride[] {
  const key = routeKey(route);
  const known = steps.some((step) => routeKey(step) === key);
  const rest = known ? steps.filter((step) => routeKey(step) !== key) : steps.slice(1);
  return [route, ...rest].map(({ provider, model }) => ({ provider, model }));
}

interface VectorShape {
  /** Declared Embedding Space, or the model ID, which is the default. */
  readonly space: string;
  readonly dimensions?: number;
  /** Whether the model is in the catalog, so its space is certain. */
  readonly known: boolean;
}

function shapeOf(catalog: readonly AiCapabilityModel[], route: AiModelOverride): VectorShape {
  const key = routeKey(route);
  const entry = catalog.find((model) => routeKey(model) === key);
  return {
    space: entry?.space ?? route.model,
    ...(entry?.dimensions !== undefined ? { dimensions: entry.dimensions } : {}),
    known: entry !== undefined,
  };
}

function comparable(a: VectorShape, b: VectorShape): boolean {
  return (
    a.space === b.space &&
    (a.dimensions === undefined || b.dimensions === undefined || a.dimensions === b.dimensions)
  );
}

/** Whether vectors of two routes can live in one index, as far as the catalog tells. */
export function sharesEmbeddingSpace(
  catalog: readonly AiCapabilityModel[],
  a: AiModelOverride,
  b: AiModelOverride,
): boolean {
  return comparable(shapeOf(catalog, a), shapeOf(catalog, b));
}

/**
 * Whether switching from `active` to `next` steps makes the vectors stored so far unusable. A ladder
 * that certainly mixes spaces reports `false`, because the server rejects it.
 */
export function requiresReindex(
  catalog: readonly AiCapabilityModel[],
  active: readonly AiModelOverride[],
  next: readonly AiModelOverride[],
): boolean {
  const [from] = active;
  const [to] = next;
  if (from === undefined || to === undefined || sharesEmbeddingSpace(catalog, from, to)) return false;
  const shapes = next.map((route) => shapeOf(catalog, route)).filter((shape) => shape.known);
  return shapes.every((shape) => comparable(shapes[0]!, shape));
}
