/**
 * Capability sources: what the AI Settings Service needs to know about one AI Capability, read from
 * the Router in one shape for chat, embedding, image and transcription.
 *
 * @internal
 * @module
 */

import { PelenError } from "../../ai/errors.js";
import { routeCooldowns } from "../../ai/status.js";
import { transcriptionRouteCooldowns } from "../../ai/transcription.js";
import type {
  CapabilityModel,
  Catalog,
  CatalogModel,
  Cooldown,
  ModelCapabilities,
  ProviderModelDiscovery,
  ProviderModelDiscoveryOptions,
  ProviderStatus,
  Router,
  RouterStatus,
} from "../../ai/types.js";
import type {
  AiCapability,
  AiCapabilityModel,
  AiCapabilityProviderStatus,
  AiCapabilityTag,
  AiLadderRouteStatus,
  AiProviderModelOption,
  AiProviderModels,
  AiRoute,
} from "../protocol.js";
import { copyRoute, includesRoute, isLadderId, latestCooldownUntil, modelLabel } from "./ai-settings-shared.js";

type Availability = Pick<AiLadderRouteStatus, "state" | "cooldownUntil">;

/** Status of one capability, before the principal's saved ladder is applied. */
export interface CapabilityStatus {
  readonly deployment: readonly AiRoute[];
  readonly catalog: readonly AiCapabilityModel[];
  /** Providers whose models can be steps, described for the active steps. */
  providers(active: readonly AiRoute[]): AiCapabilityProviderStatus[];
  /** Availability of one step. `saved` steps have already passed deployment policy. */
  availability(route: AiRoute, saved: boolean): Availability;
}

/** Router state that every capability source of one snapshot shares. */
export interface DeploymentState {
  readonly status: RouterStatus;
  readonly catalog: Catalog;
}

/** Reads, validates and lists one AI Capability. */
export interface CapabilitySource {
  /** Whether the Router can validate a ladder, so that one can be saved. */
  readonly editable: boolean;
  status(deployment: DeploymentState, signal: AbortSignal | undefined): CapabilityStatus | Promise<CapabilityStatus>;
  /** Throws a `PelenError` when deployment policy rejects the ladder. */
  validate(routes: readonly AiRoute[]): void;
  /** Lists one provider's models; throws a `PelenError` for a provider that cannot serve the capability. */
  listModels(
    provider: string,
    options: ProviderModelDiscoveryOptions,
  ): Promise<Pick<AiProviderModels, "issues" | "checkedAt"> & { models: AiProviderModelOption[] }>;
}

function toCapabilityTags(capabilities: ModelCapabilities | undefined): AiCapabilityTag[] {
  const tags: AiCapabilityTag[] = [];
  if (capabilities?.images === true) tags.push("vision");
  if (capabilities?.tools === true) tags.push("tools");
  if (capabilities?.jsonSchema === true || capabilities?.jsonObject === true) tags.push("json");
  return tags;
}

function toChatModel(entry: CatalogModel): AiCapabilityModel {
  const label = modelLabel(entry.name);
  return {
    provider: String(entry.provider),
    model: String(entry.id),
    ...(label !== undefined ? { label } : {}),
    capabilities: toCapabilityTags(entry.capabilities),
  };
}

function toCapabilityModel(entry: Omit<CapabilityModel, "source">): AiCapabilityModel {
  const label = modelLabel(entry.label);
  return {
    provider: entry.provider,
    model: entry.id,
    ...(label !== undefined ? { label } : {}),
    capabilities: [],
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.default === true ? { default: true } : {}),
    ...(entry.loaded !== undefined ? { loaded: entry.loaded } : {}),
    ...(entry.dimensions !== undefined ? { dimensions: entry.dimensions } : {}),
    ...(entry.space !== undefined ? { space: entry.space } : {}),
  };
}

function availabilityFrom(configured: boolean, cooldowns: readonly Cooldown[]): Availability {
  if (!configured) return { state: "unconfigured" };
  const cooldownUntil = latestCooldownUntil(cooldowns);
  return cooldownUntil === undefined ? { state: "ready" } : { state: "cooldown", cooldownUntil };
}

/** Availability of a provider for chat: cooling down only while every one of its active steps is. */
export function chatProviderAvailability(
  status: RouterStatus,
  entry: ProviderStatus,
  active: readonly AiRoute[],
): Availability {
  const steps = active.filter((route) => route.provider === entry.provider).map((route) => route.model);
  const options = (steps.length > 0 ? steps : [entry.defaultModel])
    .map((model) => availabilityFrom(entry.configured, routeCooldowns(status, entry, model)));
  // ISO timestamps sort chronologically, and a ready step has none.
  return options.reduce((best, next) => (next.cooldownUntil ?? "") < (best.cooldownUntil ?? "") ? next : best);
}

/** Whether the deployment Catalog lists the Route as allowed. */
export function catalogAllows(catalog: Catalog, { provider, model }: AiRoute): boolean {
  return catalog.models.some((entry) => entry.allowed === true && entry.provider === provider && entry.id === model);
}

function chatDeployment(status: RouterStatus): AiRoute[] {
  if (status.routes !== undefined) return status.routes.map(copyRoute);
  const providers = status.ladder ?? status.providers.map((entry) => entry.provider);
  return [...new Set(providers)].flatMap((provider) => {
    const entry = status.providers.find((candidate) => candidate.provider === provider);
    return entry === undefined ? [] : [{ provider: entry.provider, model: entry.defaultModel }];
  });
}

function chatSource(router: Router): CapabilitySource {
  const { ladderSettings, modelSettings } = router;

  async function discover(provider: string, options: ProviderModelDiscoveryOptions): Promise<ProviderModelDiscovery> {
    if (ladderSettings !== undefined) {
      try {
        return await ladderSettings.listProviderModels(provider, options);
      } catch (error) {
        // Providers outside the deployment ladder still have models to enable and disable.
        if (modelSettings === undefined || !(error instanceof PelenError) || error.code !== "invalid_request") throw error;
      }
    }
    if (modelSettings === undefined) throw new PelenError("unsupported_capability");
    return modelSettings.listProviderModels(provider, options);
  }

  return {
    editable: ladderSettings !== undefined,
    status({ status, catalog }) {
      const deployment = chatDeployment(status);
      // A ladder accepts only providers of the deployment ladder, so offer no others.
      const onLadder = new Set(status.ladder ?? deployment.map((route) => route.provider));
      const entries = status.providers.filter((entry) => onLadder.has(entry.provider));
      return {
        deployment,
        catalog: catalog.models
          .filter((entry) => entry.allowed === true && onLadder.has(entry.provider) && isLadderId(entry.id))
          .map(toChatModel),
        providers: (active) => entries.map((entry) => ({
          id: entry.provider,
          ...chatProviderAvailability(status, entry, active),
          defaultModel: entry.defaultModel,
        })),
        availability(route, saved) {
          const entry = entries.find((candidate) => candidate.provider === route.provider);
          const known = saved || status.routes !== undefined || catalogAllows(catalog, route);
          return entry === undefined || !known
            ? { state: "unconfigured" }
            : availabilityFrom(entry.configured, routeCooldowns(status, entry, route.model));
        },
      };
    },
    validate(routes) {
      if (ladderSettings === undefined) throw new PelenError("unsupported_capability");
      ladderSettings.validateLadder(routes);
    },
    async listModels(provider, options) {
      const { models, issues, checkedAt } = await discover(provider, options);
      return {
        models: models
          .filter((entry) => entry.allowed && entry.provider === provider && isLadderId(entry.id))
          .map((entry) => ({ ...toChatModel(entry), source: entry.source })),
        issues: [...issues],
        checkedAt,
      };
    },
  };
}

function providerLoaded(
  provider: string,
  active: readonly AiRoute[],
  catalog: readonly AiCapabilityModel[],
): boolean | undefined {
  const models = catalog.filter((entry) => entry.provider === provider);
  if (!models.some((entry) => entry.loaded !== undefined)) return undefined;
  const steps = active.filter((route) => route.provider === provider);
  if (steps.length === 0) return models.some((entry) => entry.loaded === true);
  const known = steps.map((step) => models.find((entry) => entry.model === step.model)?.loaded);
  if (known.includes(true)) return true;
  return known.every((loaded) => loaded === false) ? false : undefined;
}

function otherSource(router: Router, capability: Exclude<AiCapability, "chat">): CapabilitySource | undefined {
  const settings = router.capabilitySettings?.[capability];
  const { transcriptionSettings } = router;
  if (settings === undefined || (capability === "transcription" && transcriptionSettings === undefined)) return undefined;

  return {
    editable: true,
    async status(deployment, signal) {
      const options = signal === undefined ? undefined : { signal };
      // Only the transcription status knows the Quota Scope of each model.
      const transcription = capability === "transcription" ? await transcriptionSettings!.status(options) : undefined;
      const status = transcription ?? await settings.status(options);
      const catalog = (status.catalog as readonly (Omit<CapabilityModel, "source"> & Partial<Pick<CapabilityModel, "source">>)[])
        .filter((entry) => isLadderId(entry.id))
        .map((entry) => ({
          ...toCapabilityModel(entry),
          ...(entry.source !== undefined ? { source: entry.source } : {}),
        }));
      return {
        deployment: status.routes.map(copyRoute),
        catalog,
        providers: (active) => status.providers.map((entry) => {
          const loaded = providerLoaded(entry.provider, active, catalog);
          return {
            id: entry.provider,
            kind: entry.kind,
            state: entry.state,
            ...(entry.cooldownUntil !== undefined ? { cooldownUntil: entry.cooldownUntil } : {}),
            ...(entry.defaultModel !== undefined ? { defaultModel: entry.defaultModel } : {}),
            ...(loaded !== undefined ? { loaded } : {}),
          };
        }),
        availability({ provider, model }) {
          const entry = status.providers.find((candidate) => candidate.provider === provider);
          if (entry === undefined) {
            // A provider without any listed model is absent from the status but can still serve a saved step.
            const registered = deployment.status.providers.find((candidate) => candidate.provider === provider);
            if (registered === undefined) return { state: "unconfigured" };
            // Transcription shares the Quota Scope of chat; the other capabilities have their own.
            return availabilityFrom(
              registered.configured,
              transcription === undefined ? [] : routeCooldowns(deployment.status, registered, model),
            );
          }
          const cooldowns = transcription && transcriptionRouteCooldowns(transcription, provider, model);
          if (cooldowns !== undefined) return availabilityFrom(entry.configured, cooldowns);
          return {
            state: entry.state,
            ...(entry.cooldownUntil !== undefined ? { cooldownUntil: entry.cooldownUntil } : {}),
          };
        },
      };
    },
    validate(routes) {
      settings.validateRoutes(routes);
    },
    async listModels(provider, options) {
      const { models, issues, checkedAt } = await settings.listProviderModels(provider, options);
      return {
        models: models
          .filter((entry) => isLadderId(entry.id))
          .map((entry) => ({ ...toCapabilityModel(entry), source: entry.source })),
        issues: [...issues],
        checkedAt,
      };
    },
  };
}

/** Creates the source of one capability, or `undefined` when the Router does not support it. */
export function createCapabilitySource(router: Router, capability: AiCapability): CapabilitySource | undefined {
  return capability === "chat" ? chatSource(router) : otherSource(router, capability);
}

/** Whether a ladder contains the Route, also under Gemini's `models/` prefix. */
export function ladderUses(
  active: readonly AiRoute[],
  route: AiRoute,
  providers: readonly AiCapabilityProviderStatus[] | undefined,
): boolean {
  if (includesRoute(active, route)) return true;
  // Gemini accepts `models/<id>` and `<id>` for the same model. Without a status, the kind is unknown.
  const kind = providers?.find((entry) => entry.id === route.provider)?.kind;
  if (kind !== undefined && kind !== "gemini") return false;
  const bare = route.model.replace(/^models\//, "");
  return includesRoute(active, { ...route, model: bare }) || includesRoute(active, { ...route, model: `models/${bare}` });
}
