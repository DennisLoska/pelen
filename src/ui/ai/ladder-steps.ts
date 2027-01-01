import type { AiCapability, AiCapabilityModel, AiLadderState, AiRoute } from "../../chat/index.js";
import { routeKey } from "./merge-models.js";

/** Steps the server currently follows: a valid saved ladder, else the deployment ladder. */
export function activeSteps(ladder: AiLadderState): readonly AiRoute[] {
  return ladder.invalid ? ladder.deployment : (ladder.saved ?? ladder.deployment);
}

/** Steps an editor starts from: the saved ladder, even an invalid one, so that it can be repaired. */
export function editableSteps(ladder: AiLadderState): readonly AiRoute[] {
  return ladder.saved?.length ? ladder.saved : ladder.deployment;
}

/** Whether both lists have the same steps in the same order. */
export function sameRoutes(a: readonly AiRoute[], b: readonly AiRoute[]): boolean {
  return a.length === b.length && a.every((route, index) => routeKey(route) === routeKey(b[index]!));
}

/** A step with an ID that stays the same while the step moves or changes its model. */
export interface LadderStep extends AiRoute {
  readonly id: string;
}

/**
 * Gives every route an ID. Routes that `previous` already had keep theirs, so rows, focus and a
 * running drag survive a new snapshot.
 */
export function toSteps(routes: readonly AiRoute[], previous: readonly LadderStep[], createId: () => string): LadderStep[] {
  const left = [...previous];
  const take = (matches: (step: LadderStep) => boolean): string | undefined => {
    const index = left.findIndex(matches);
    return index === -1 ? undefined : left.splice(index, 1)[0]!.id;
  };
  const exact = routes.map((route) => take((step) => routeKey(step) === routeKey(route)));
  return routes.map(({ provider, model }, index) => ({
    id: exact[index] ?? take((step) => step.provider === provider) ?? createId(),
    provider,
    model,
  }));
}

/** Gemini accepts `models/<id>` and `<id>` for the same model. */
function canonicalKey({ provider, model }: AiRoute): string {
  return routeKey({ provider, model: model.replace(/^models\//, "") });
}

/**
 * Builds the ladder that serves `route` first. A model that already is a step moves to the front, so
 * no step is lost; any other model replaces the first step.
 */
export function withFirstStep(
  steps: readonly AiRoute[],
  route: AiRoute,
): AiRoute[] {
  const key = canonicalKey(route);
  const known = steps.some((step) => canonicalKey(step) === key);
  const rest = known ? steps.filter((step) => canonicalKey(step) !== key) : steps.slice(1);
  return [route, ...rest].map(({ provider, model }) => ({ provider, model }));
}

/**
 * Ladder after the user picked `route`. An embedding model from another Embedding Space replaces every
 * step, because the server rejects a ladder that mixes spaces.
 */
export function withPick(
  capability: AiCapability,
  catalog: readonly AiCapabilityModel[],
  steps: readonly AiRoute[],
  route: AiRoute,
): AiRoute[] {
  return capability === "embedding" && !sharesEveryStep(catalog, steps, route)
    ? [{ provider: route.provider, model: route.model }]
    : withFirstStep(steps, route);
}

interface VectorShape {
  /** Declared Embedding Space, or the model ID, which is the default. */
  readonly space: string;
  readonly dimensions?: number;
  /** Whether the model is in the catalog, so its space is certain. */
  readonly known: boolean;
}

function shapeOf(catalog: readonly AiCapabilityModel[], route: AiRoute): VectorShape {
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
  steps: readonly AiRoute[],
): VectorShape[] {
  const shapes = steps.map((step) => shapeOf(catalog, step));
  const known = shapes.filter((shape) => shape.known);
  return known.length > 0 ? known : shapes.slice(0, 1);
}

/** Whether vectors of `route` can live in one index with those of `steps`, as far as the catalog tells. */
export function sharesEveryStep(
  catalog: readonly AiCapabilityModel[],
  steps: readonly AiRoute[],
  route: AiRoute,
): boolean {
  return fitOneIndex([...shapesOf(catalog, steps), shapeOf(catalog, route)]);
}

/**
 * Whether switching from `active` to `next` steps makes the vectors stored so far unusable. A ladder
 * that certainly mixes spaces reports `false`, because the server rejects it.
 */
export function requiresReindex(
  catalog: readonly AiCapabilityModel[],
  active: readonly AiRoute[],
  next: readonly AiRoute[],
): boolean {
  if (active.length === 0 || next.length === 0) return false;
  const target = shapesOf(catalog, next);
  return fitOneIndex(target) && !fitOneIndex([...shapesOf(catalog, active), ...target]);
}
