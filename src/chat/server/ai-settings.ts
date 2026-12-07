import { routeCooldowns } from "../../ai/status.js";
import type {
  Catalog,
  CatalogModel,
  Cooldown,
  ModelCapabilities,
  ProviderStatus,
  Router,
  RouterStatus,
} from "../../ai/types.js";
import type {
  AiCapabilityTag,
  AiCatalogModel,
  AiModelOverride,
  AiProviderStatus,
  AiQuickPick,
  AiSettingsSnapshot,
  ChatErrorCode,
} from "../protocol.js";

type MaybePromise<T> = T | Promise<T>;

export interface BuildAiSettingsSnapshotOptions {
  quickPicks?: readonly AiQuickPick[];
  defaults?: AiModelOverride;
  now?: () => Date;
}

export interface CreateAiSettingsHandlerOptions<Ctx = undefined> {
  router: Router;
  /** Resolves the request context; return `null` to reject with 401. Defaults to `undefined` ctx. */
  authorize?: (req: Request) => MaybePromise<Ctx | null>;
  getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
  quickPicks?: readonly AiQuickPick[];
  defaults?: AiModelOverride;
  now?: () => Date;
}

export type AiSettingsHandler = (req: Request) => Promise<Response>;

const MAX_BODY_BYTES = 16_384;
const ALLOWED_METHODS = "GET, PUT, DELETE";
const TOO_LARGE = Symbol("too-large");

const ERROR_MESSAGES = {
  methodNotAllowed: "Method not allowed.",
  unauthorized: "Unauthorized.",
  tooLarge: "Request body is too large.",
  invalidRequest: "Invalid AI settings request.",
  unknownModel: "Unknown or disallowed model.",
  internal: "Something went wrong. Please try again.",
} as const;

function jsonResponse(status: number, body: unknown, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

function jsonError(
  status: number,
  code: ChatErrorCode,
  message: string,
  headers?: HeadersInit,
): Response {
  return jsonResponse(status, { error: { code, message } }, headers);
}

async function readBody(req: Request, maxBytes: number): Promise<string | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    if (req.body !== null) {
      try {
        void req.body.cancel().catch(() => {});
      } catch {
        // Stream may already be locked or disturbed.
      }
    }
    return TOO_LARGE;
  }
  if (req.body === null) {
    return "";
  }
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        return TOO_LARGE;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    if (!complete) {
      try {
        void reader.cancel().catch(() => {});
      } catch {
        // Ignore cancel errors during cleanup.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
  return text + decoder.decode();
}

function latestCooldownUntil(cooldowns: readonly Cooldown[]): string | undefined {
  let maxUntil: number | undefined;
  for (const entry of cooldowns) {
    if (typeof entry.until === "number" && Number.isFinite(entry.until)) {
      if (maxUntil === undefined || entry.until > maxUntil) {
        maxUntil = entry.until;
      }
    }
  }
  return maxUntil !== undefined ? new Date(maxUntil).toISOString() : undefined;
}

function toProviderStatus(
  entry: ProviderStatus,
  ladderIndex: number | undefined,
  cooldowns: readonly Cooldown[],
): AiProviderStatus {
  const id = String(entry.provider);
  const ladderPart = ladderIndex !== undefined ? { ladderIndex } : {};
  if (!entry.configured) {
    return { id, state: "unconfigured", ...ladderPart };
  }
  const cooldownUntil = latestCooldownUntil(cooldowns);
  if (cooldownUntil !== undefined) {
    return { id, state: "cooldown", cooldownUntil, ...ladderPart };
  }
  return { id, state: "ready", ...ladderPart };
}

function toCapabilityTags(capabilities?: ModelCapabilities): AiCapabilityTag[] {
  const tags: AiCapabilityTag[] = [];
  if (capabilities === undefined) {
    return tags;
  }
  if (capabilities.images === true) {
    tags.push("vision");
  }
  if (capabilities.tools === true) {
    tags.push("tools");
  }
  if (capabilities.jsonSchema === true || capabilities.jsonObject === true) {
    tags.push("json");
  }
  return tags;
}

function toCatalogModel(entry: CatalogModel): AiCatalogModel {
  const model: AiCatalogModel = {
    provider: String(entry.provider),
    model: String(entry.id),
    capabilities: toCapabilityTags(entry.capabilities),
  };
  if (typeof entry.name === "string" && entry.name.length > 0) {
    model.label = entry.name;
  }
  return model;
}

function cloneOverride(override: AiModelOverride): AiModelOverride {
  return { provider: override.provider, model: override.model };
}

function cloneQuickPick(pick: AiQuickPick): AiQuickPick {
  const copy: AiQuickPick = {
    id: pick.id,
    label: pick.label,
    provider: pick.provider,
    model: pick.model,
  };
  if (pick.description !== undefined) {
    copy.description = pick.description;
  }
  if (pick.capabilities !== undefined) {
    copy.capabilities = [...pick.capabilities];
  }
  return copy;
}

function resolveEffectiveRoute(
  status: RouterStatus,
  ladder: readonly string[],
  catalog: readonly AiCatalogModel[],
  pinned?: AiModelOverride,
): AiModelOverride | null {
  function available(route: AiModelOverride): boolean {
    const entry = status.providers.find(provider => provider.provider === route.provider);
    return entry?.configured === true &&
      latestCooldownUntil(routeCooldowns(status, entry, route.model)) === undefined &&
      catalog.some(model => model.provider === route.provider && model.model === route.model);
  }
  if (pinned !== undefined) return available(pinned) ? cloneOverride(pinned) : null;
  for (const providerId of ladder) {
    const provider = status.providers.find(entry => entry.provider === providerId);
    if (provider === undefined) continue;
    const route = { provider: providerId, model: provider.defaultModel };
    if (available(route)) return route;
  }
  return null;
}

function parseOverrideBody(value: unknown): AiModelOverride | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.provider !== "string" ||
    record.provider.trim().length === 0 ||
    typeof record.model !== "string" ||
    record.model.trim().length === 0
  ) {
    return null;
  }
  return { provider: record.provider, model: record.model };
}

function assembleAiSettingsSnapshot(
  status: RouterStatus,
  rawCatalog: Catalog,
  override: AiModelOverride | null,
  opts: BuildAiSettingsSnapshotOptions = {},
): AiSettingsSnapshot {
  const ladder =
    status.ladder !== undefined
      ? status.ladder.map((id) => String(id))
      : status.providers.map((entry) => String(entry.provider));
  const ladderIndexById = new Map<string, number>();
  ladder.forEach((id, index) => {
    if (!ladderIndexById.has(id)) {
      ladderIndexById.set(id, index);
    }
  });
  const providers = status.providers.map((entry) =>
    toProviderStatus(entry, ladderIndexById.get(String(entry.provider)), routeCooldowns(status, entry, entry.defaultModel)),
  );
  const catalog = rawCatalog.models
    .filter((entry) => entry.allowed === true)
    .map(toCatalogModel);
  const cleanOverride = override !== null ? cloneOverride(override) : null;
  const pinned = cleanOverride ?? opts.defaults;
  const effective = resolveEffectiveRoute(status, ladder, catalog, pinned);
  const target = effective ?? pinned;
  let effectiveStatus: AiSettingsSnapshot["effectiveStatus"];
  if (target !== undefined && target !== null) {
    const entry = status.providers.find(provider => provider.provider === target.provider);
    if (entry === undefined || !catalog.some(model => model.provider === target.provider && model.model === target.model)) {
      effectiveStatus = { state: "unconfigured" };
    } else {
      const { state, cooldownUntil } = toProviderStatus(entry, undefined, routeCooldowns(status, entry, target.model));
      effectiveStatus = { state, ...(cooldownUntil !== undefined ? { cooldownUntil } : {}) };
    }
  }
  const now = opts.now ?? (() => new Date());

  return {
    source: cleanOverride !== null ? "override" : "defaults",
    effective,
    ...(effectiveStatus !== undefined ? { effectiveStatus } : {}),
    override: cleanOverride,
    ladder,
    providers,
    catalog,
    quickPicks: (opts.quickPicks ?? []).map(cloneQuickPick),
    updatedAt: now().toISOString(),
  };
}

/**
 * Builds a sanitized, serializable AI Settings Snapshot from a `pelen/ai` Router and optional
 * active Model Override. Router objects are never spread so credentials cannot leak.
 */
export async function buildAiSettingsSnapshot(
  router: Router,
  override: AiModelOverride | null,
  opts: BuildAiSettingsSnapshotOptions = {},
): Promise<AiSettingsSnapshot> {
  const [status, rawCatalog] = await Promise.all([router.status(), router.listModels()]);
  return assembleAiSettingsSnapshot(status, rawCatalog, override, opts);
}

/**
 * Creates a Fetch-standard AI Settings handler supporting `GET`, `PUT`, and `DELETE` over
 * caller-provided `getOverride` / `setOverride` callbacks.
 */
export function createAiSettingsHandler<Ctx = undefined>(
  opts: CreateAiSettingsHandlerOptions<Ctx>,
): AiSettingsHandler {
  const snapshotOpts: BuildAiSettingsSnapshotOptions = {
    ...(opts.quickPicks !== undefined ? { quickPicks: opts.quickPicks } : {}),
    ...(opts.defaults !== undefined ? { defaults: opts.defaults } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
  };

  return async (req) => {
    const method = req.method;
    if (method !== "GET" && method !== "PUT" && method !== "DELETE") {
      return jsonError(405, "bad_request", ERROR_MESSAGES.methodNotAllowed, {
        allow: ALLOWED_METHODS,
      });
    }

    let ctx: Ctx;
    if (opts.authorize !== undefined) {
      let authorized: Ctx | null;
      try {
        authorized = await opts.authorize(req);
      } catch {
        return jsonError(500, "internal", ERROR_MESSAGES.internal);
      }
      if (authorized === null) {
        return jsonError(401, "unauthorized", ERROR_MESSAGES.unauthorized);
      }
      ctx = authorized;
    } else {
      ctx = undefined as Ctx;
    }

    if (method === "GET") {
      try {
        const override = await opts.getOverride(ctx);
        const snapshot = await buildAiSettingsSnapshot(opts.router, override, snapshotOpts);
        return jsonResponse(200, snapshot);
      } catch {
        return jsonError(500, "internal", ERROR_MESSAGES.internal);
      }
    }

    if (method === "DELETE") {
      try {
        const snapshot = await buildAiSettingsSnapshot(opts.router, null, snapshotOpts);
        await opts.setOverride(ctx, null);
        return jsonResponse(200, snapshot);
      } catch {
        return jsonError(500, "internal", ERROR_MESSAGES.internal);
      }
    }

    let raw: string | typeof TOO_LARGE;
    try {
      raw = await readBody(req, MAX_BODY_BYTES);
    } catch {
      return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
    }
    if (raw === TOO_LARGE) {
      return jsonError(413, "bad_request", ERROR_MESSAGES.tooLarge);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
    }
    const candidate = parseOverrideBody(parsed);
    if (candidate === null) {
      return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
    }

    try {
      const rawCatalog = await opts.router.listModels();
      const allowed = rawCatalog.models.some(
        (entry) =>
          entry.allowed === true &&
          entry.provider === candidate.provider &&
          entry.id === candidate.model,
      );
      if (!allowed) {
        return jsonError(400, "bad_request", ERROR_MESSAGES.unknownModel);
      }

      const status = await opts.router.status();
      const snapshot = assembleAiSettingsSnapshot(status, rawCatalog, candidate, snapshotOpts);
      await opts.setOverride(ctx, candidate);
      return jsonResponse(200, snapshot);
    } catch {
      return jsonError(500, "internal", ERROR_MESSAGES.internal);
    }
  };
}
