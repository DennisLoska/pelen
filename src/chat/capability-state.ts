import type {
  AiCapability,
  AiCapabilityState,
  AiLadderRouteStatus,
  AiModelOverride,
  AiSettingsSnapshot,
  AiVoiceSettingsSnapshot,
} from "./protocol.js";

function transcriptionState(
  voice: AiVoiceSettingsSnapshot,
  disabled: readonly AiModelOverride[],
): AiCapabilityState {
  const includes = (routes: readonly AiModelOverride[], { provider, model }: AiModelOverride): boolean =>
    routes.some((route) => route.provider === provider && route.model === model);
  const inUse = voice.override === null ? voice.routes : [...voice.routes, voice.override];
  const providers = voice.providers.map(({ id, kind, state, cooldownUntil, defaultModel }) => ({
    id,
    kind,
    state,
    ...(cooldownUntil !== undefined ? { cooldownUntil } : {}),
    defaultModel,
  }));
  const routes = voice.ladderRoutes ?? voice.routes.map(({ provider, model }): AiLadderRouteStatus => {
    const { effective, effectiveStatus } = voice;
    // The server checked the effective route's own quota; the provider state covers the other steps.
    if (effectiveStatus !== undefined && effective?.provider === provider && effective.model === model) {
      return { provider, model, ...effectiveStatus };
    }
    const status = providers.find((entry) => entry.id === provider);
    return {
      provider,
      model,
      state: status?.state ?? "unconfigured",
      ...(status?.cooldownUntil !== undefined ? { cooldownUntil: status.cooldownUntil } : {}),
    };
  });
  return {
    editable: voice.editable,
    effective: voice.effective,
    ...(voice.effectiveStatus !== undefined ? { effectiveStatus: voice.effectiveStatus } : {}),
    override: voice.override,
    providers,
    catalog: voice.catalog
      .filter((entry) => !includes(disabled, entry) || includes(inUse, entry))
      .map((entry) => ({ ...entry, capabilities: [] })),
    routes,
    ...(voice.ladderSettings !== undefined ? { ladder: voice.ladderSettings } : {}),
  };
}

/**
 * Reads one AI Capability from an AI Settings Snapshot in a shape shared by all capabilities.
 *
 * Chat and transcription are projected from the fields the snapshot already has, so no data is sent twice.
 *
 * @param snapshot - AI Settings Snapshot from the server.
 * @param capability - AI Capability to read.
 * @returns The capability's state, or `undefined` when the server does not expose the capability.
 * @example
 * ```ts
 * import { capabilityState, type AiSettingsSnapshot } from "@pelen/kit/chat";
 *
 * declare const snapshot: AiSettingsSnapshot;
 *
 * const embedding = capabilityState(snapshot, "embedding");
 * console.log(embedding?.effective?.model, embedding?.ladder?.revision);
 * ```
 */
export function capabilityState(
  snapshot: AiSettingsSnapshot,
  capability: AiCapability,
): AiCapabilityState | undefined {
  switch (capability) {
    case "chat":
      return {
        editable: true,
        effective: snapshot.effective,
        ...(snapshot.effectiveStatus !== undefined ? { effectiveStatus: snapshot.effectiveStatus } : {}),
        override: snapshot.override,
        providers: snapshot.providers,
        catalog: snapshot.catalog,
        routes: snapshot.ladderRoutes ?? [],
        ...(snapshot.ladderSettings !== undefined ? { ladder: snapshot.ladderSettings } : {}),
      };
    case "transcription":
      return snapshot.voiceSettings === undefined
        ? undefined
        : transcriptionState(snapshot.voiceSettings, snapshot.modelSettings?.disabled ?? []);
    case "embedding":
    case "image":
      return snapshot.capabilities?.[capability];
  }
}
