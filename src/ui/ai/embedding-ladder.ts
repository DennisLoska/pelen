import type { AiCapabilityModel, AiLadderState, AiModelOverride } from "../../chat/index.js";
import { routeKey } from "./merge-models.js";

/** Steps the server currently follows: a valid saved ladder, else the deployment ladder. */
export function activeSteps(ladder: AiLadderState): readonly AiModelOverride[] {
  return ladder.invalid ? ladder.deployment : (ladder.saved ?? ladder.deployment);
}

/** Gemini accepts `models/<id>` and `<id>` for the same model. */
function canonicalKey({ provider, model }: AiModelOverride): string {
  return routeKey({ provider, model: model.replace(/^models\//, "") });
}

/**
 * Builds the ladder that serves `route` first. A model that already is a step moves to the front, so
 * no step is lost; any other model replaces the first step.
 */
export function withFirstStep(
  steps: readonly AiModelOverride[],
  route: AiModelOverride,
): AiModelOverride[] {
  const key = canonicalKey(route);
  const known = steps.some((step) => canonicalKey(step) === key);
  const rest = known ? steps.filter((step) => canonicalKey(step) !== key) : steps.slice(1);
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
  const key = canonicalKey(route);
  const entry = catalog.find((model) => canonicalKey(model) === key);
  return {
    space: entry?.space ?? route.model,
    ...(entry?.dimensions !== undefined ? { dimensions: entry.dimensions } : {}),
    known: entry !== undefined,
  };
}

/** The server's rule: one space, and no two different known vector lengths. */
function fitOneIndex(shapes: readonly VectorShape[]): boolean {
  const lengths = shapes.flatMap(({ dimensions }) => (dimensions === undefined ? [] : [dimensions]));
  return new Set(shapes.map(({ space }) => space)).size <= 1 && new Set(lengths).size <= 1;
}

/** Shapes that tell where a ladder's vectors live; the space of an unlisted model is only a guess. */
function shapesOf(
  catalog: readonly AiCapabilityModel[],
  steps: readonly AiModelOverride[],
): VectorShape[] {
  const shapes = steps.map((step) => shapeOf(catalog, step));
  const known = shapes.filter((shape) => shape.known);
  return known.length > 0 ? known : shapes.slice(0, 1);
}

/** Whether vectors of `route` can live in one index with those of `steps`, as far as the catalog tells. */
export function sharesEveryStep(
  catalog: readonly AiCapabilityModel[],
  steps: readonly AiModelOverride[],
  route: AiModelOverride,
): boolean {
  return fitOneIndex([...shapesOf(catalog, steps), shapeOf(catalog, route)]);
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
  if (active.length === 0 || next.length === 0) return false;
  const target = shapesOf(catalog, next);
  return fitOneIndex(target) && !fitOneIndex([...shapesOf(catalog, active), ...target]);
}
