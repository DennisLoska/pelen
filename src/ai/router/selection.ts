import { isRouteId, matchesModel, routeKey } from "../config.js";
import type { NormalizedRouterConfig } from "../config.js";
import { PelenError, ModelNotAllowedError } from "../errors.js";
import { resolveOpenCodeProtocol } from "../providers/opencode-go.js";
import type { RequestOptions, Route, RouteLadder } from "../types.js";

export interface RouteSelection {
  routes: readonly Route[];
  pinned: boolean;
}

export function validateLadder(config: NormalizedRouterConfig, ladder: RouteLadder): void {
  if (!Array.isArray(ladder) || ladder.length === 0) {
    throw new PelenError("invalid_request", { hint: "The Route Ladder must be a non-empty array." });
  }

  const providers = new Map(config.providers.map(provider => [provider.id, provider]));
  const seen = new Set<string>();
  const routes: readonly Route[] = ladder;
  for (const route of routes) {
    if (typeof route !== "object" || route === null || Array.isArray(route) ||
        !isRouteId(route.provider) || !isRouteId(route.model)) {
      throw new PelenError("invalid_request", { hint: "Each Route Ladder entry must have valid Provider and Model IDs." });
    }
    const provider = providers.get(route.provider);
    if (provider === undefined || !config.ladder.includes(route.provider)) {
      throw new PelenError("invalid_request", { hint: "Route Ladder Providers must belong to the deployment Ladder." });
    }
    const key = routeKey(route);
    if (seen.has(key)) {
      throw new PelenError("invalid_request", { hint: "Each Provider and Model pair may appear only once in the Route Ladder." });
    }
    seen.add(key);

    let allowed: boolean;
    try {
      allowed = matchesModel(route.model, provider.allow);
      if (allowed && provider.kind === "opencode-go") resolveOpenCodeProtocol(provider, route.model);
    } catch {
      throw new PelenError("invalid_request", { hint: "The Provider could not validate the Route Ladder Model." });
    }
    if (!allowed) {
      throw new PelenError("invalid_request", { hint: "Route Ladder Models must match their Provider's Allowlist." });
    }
  }
}

export function selectRoutes(config: NormalizedRouterConfig, request: RequestOptions): RouteSelection {
  const override = request.ladder;
  if (override !== undefined) validateLadder(config, override);
  const providers = new Map(config.providers.map(provider => [provider.id, provider]));
  // Capture the validated rows before any asynchronous work can change the caller's Ladder.
  const steps = (override ?? config.routes).map(({ provider, model }) => ({ provider, model }));
  let route: Route;
  if (request.provider !== undefined) {
    const provider = providers.get(request.provider);
    if (!provider) throw new PelenError("route_unresolved");
    const prefix = provider.id + "/";
    const selected = override === undefined ? undefined : steps.find(step => step.provider === provider.id)?.model;
    const model = request.model ?? selected ?? provider.defaultModel;
    route = { provider: provider.id, model: request.model?.startsWith(prefix) ? model.slice(prefix.length) : model };
  } else if (request.model !== undefined) {
    const model = request.model;
    const prefixed = config.providers.filter(provider => model.startsWith(provider.id + "/"));
    const owners = prefixed.length > 0 ? prefixed : config.ladder.map(id => providers.get(id)!).filter(provider =>
      steps.some(step => step.provider === provider.id && step.model === model) ||
      provider.defaultModel === model || provider.models?.some(entry => entry.id === model) ||
      (provider.allow !== undefined && matchesModel(model, provider.allow)));
    if (owners.length !== 1) throw new PelenError("route_unresolved");
    const owner = owners[0]!;
    route = { provider: owner.id, model: prefixed.length ? model.slice(owner.id.length + 1) : model };
  } else if (request.fallback === false) {
    return { routes: [steps[0]!], pinned: true };
  } else {
    return { routes: steps, pinned: false };
  }
  if (!route.model) throw new PelenError("route_unresolved");
  if (!matchesModel(route.model, providers.get(route.provider)!.allow)) throw new ModelNotAllowedError(route);
  if (request.fallback !== true) return { pinned: true, routes: [route] };
  // A single step is replaced by the pin. Repeated steps lose only the exact pinned pair.
  const siblings = steps.filter(step => step.provider === route.provider).length;
  const rest = steps.filter(step =>
    step.provider !== route.provider || (siblings > 1 && step.model !== route.model));
  return { pinned: false, routes: [route, ...rest] };
}
