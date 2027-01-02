import { matchesModel, mergeHeaders, normalizeConfig, routeKey } from "../config.js";
import type { NormalizedRouterConfig, NormalizedProviderConfig } from "../config.js";
import { memoryCooldownStore } from "../cooldowns/memory.js";
import {
  isNonResponseFormatCapabilityError,
  PelenError,
  markNonResponseFormatCapabilityError,
  ModelNotAllowedError,
  RoutesExhaustedError,
} from "../errors.js";
import { isValidPromptCacheOption, resolvePromptCache } from "../prompt-cache.js";
import { describeMissingCredential } from "../providers/credentials.js";
import { createRuntimeProvider } from "../providers/index.js";
import type { RuntimeProvider } from "../providers/index.js";
import { capabilityScope, unsupportedCapabilityError } from "../capabilities.js";
import { createCapabilitySettings } from "../capability-settings.js";
import { buildCatalog } from "../catalog.js";
import { allowsRoute, createProviderDiscovery } from "../discovery.js";
import { finishEmbedding, prepareEmbedding, type PreparedEmbedding } from "../embedding.js";
import { buildStatus } from "../status.js";
import { completeStructured } from "../structured/structured.js";
import type { StructuredCapabilityMemo } from "../structured/structured.js";
import {
  allowsTranscriptionRoute,
  buildTranscriptionStatus,
  NO_STT_PROVIDER_HINT,
  normalizeTranscriptionAudio,
  resolveProviderTranscriptionCatalog,
  selectTranscriptionRoutes,
  supportsTranscription,
  unsupportedTranscriptionHint,
  type NormalizedTranscriptionAudio,
  type TranscriptionRouteSelection,
} from "../transcription.js";
import { notedEmbeddingUsage } from "../transports/partial-usage.js";
import type { ProviderRateLimits } from "../transports/rate-limits.js";
import type {
  AttemptFailure, Clock, Completion, CompletionRequest, Cooldown, CooldownStore, EmbeddingRequest,
  EmbeddingResult, EmbeddingTransportRequest, ErrorCode, FallbackEvent,
  ProviderId, RequestOptions, Route, Router, RouterConfig, RouterEvent, RouterHooks, StreamEvent,
  TextEmbedder, TranscriptionRequest, TranscriptionResult, TranscriptionTransportRequest,
  Transport, TransportRequest, Usage,
} from "../types.js";
import { normalizeUsageAttribution } from "../usage/attribution.js";
import {
  DEFAULT_MODEL_PRICING,
  evaluateProviderBudget,
  memoryUsageLedger,
  resolveUsageCostUsd,
} from "../usage/index.js";
import type { ProviderPricingTable, UsageAttribution, UsageLedger } from "../usage/index.js";
import { implicitUsageLedger, type UsageDefaults } from "../usage/ledger.js";
import { createRouterUsage } from "../usage/reporting.js";
import { cancellable, checkDeadline, createAttemptDeadline, requestDeadline } from "./deadline.js";
import type { Deadline } from "./deadline.js";
import { selectRoutes, validateLadder } from "./selection.js";

type SkipReason = "unconfigured" | "cooldown" | "budget";
type TransitionReason = ErrorCode | SkipReason;

const isModelNotFound = (error: PelenError): boolean => error.code === "invalid_request" && error.status === 404;

class CooldownSkip {}

function safeRoute(route: Route): Route {
  return new PelenError("internal", { route }).route!;
}

function safeCooldown(cooldown: Cooldown): Cooldown {
  return { key: safeRoute({ provider: cooldown.key, model: "" }).provider,
    provider: safeRoute({ provider: cooldown.provider, model: "" }).provider,
    until: cooldown.until, reason: cooldown.reason };
}

function notify<T>(
  hooks: RouterHooks | undefined,
  invoke: (target: RouterHooks, event: T) => unknown,
  event: T,
): void {
  if (!hooks) return;
  try {
    Promise.resolve(invoke(hooks, structuredClone(event))).catch(() => {});
  } catch {
    // Observability must not interfere with routing.
  }
}

function cooldownReason(code: unknown): code is Cooldown["reason"] {
  return code === "rate_limited" || code === "provider_unavailable" || code === "timeout";
}

function active(entry: Cooldown | undefined, now: number): entry is Cooldown {
  return entry !== undefined && Number.isFinite(entry.until) && entry.until > now;
}

function longer(a: Cooldown | undefined, b: Cooldown | undefined, now: number): Cooldown | undefined {
  if (!active(a, now)) return active(b, now) ? b : undefined;
  return active(b, now) && b.until > a.until ? b : a;
}

function wellFormed(entry: unknown): entry is Cooldown {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
  const candidate = entry as Record<string, unknown>;
  return (
    typeof candidate.key === "string" &&
    candidate.key.length > 0 &&
    typeof candidate.provider === "string" &&
    candidate.provider.length > 0 &&
    typeof candidate.until === "number" &&
    Number.isFinite(candidate.until) &&
    cooldownReason(candidate.reason)
  );
}

function protectedStore(external: CooldownStore, emit: (event: RouterEvent) => void, clock: Clock): CooldownStore {
  const local = memoryCooldownStore({ now: () => clock.now() });
  return {
    async get(key) {
      let stored: Cooldown | undefined;
      try {
        const candidate: unknown = await external.get(key);
        if (candidate !== undefined) {
          if (wellFormed(candidate) && candidate.key === key) {
            stored = candidate;
          } else {
            emit({ type: "cooldown-store-error", operation: "get" });
          }
        }
      } catch {
        emit({ type: "cooldown-store-error", operation: "get" });
      }
      return longer(await local.get(key), stored, clock.now());
    },
    async set(entry) {
      await local.set(entry);
      try { await external.set(entry); } catch { emit({ type: "cooldown-store-error", operation: "set" }); }
    },
    async list() {
      let stored: readonly Cooldown[] = [];
      try {
        const listed: readonly unknown[] = [...await external.list()];
        stored = listed.filter(wellFormed);
        if (stored.length !== listed.length) emit({ type: "cooldown-store-error", operation: "list" });
      } catch { emit({ type: "cooldown-store-error", operation: "list" }); }
      const remembered = await local.list();
      const now = clock.now();
      const entries = new Map<string, Cooldown>();
      for (const entry of [...stored, ...remembered]) {
        const merged = longer(entries.get(entry.key), entry, now);
        if (merged !== undefined) entries.set(entry.key, merged);
      }
      return [...entries.values()];
    },
  };
}

interface Candidate {
  route: Route;
  provider: NormalizedProviderConfig;
  runtime: RuntimeProvider;
  key: string;
}

interface Attempt {
  transport: Transport;
  request: TransportRequest;
}

interface RunControl {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly headers?: HeadersInit;
  readonly attribution?: UsageAttribution;
}

interface RequestRunHooks {
  /** Cooldown key of a route. Defaults to the provider's `quotaScope`, else its ID. */
  readonly scope?: (provider: NormalizedProviderConfig, route: Route) => string;
  /** Repeats the hint of the last failure on `routes_exhausted`, where it would otherwise be lost. */
  readonly keepFailureHint?: boolean;
  readonly deadline?: Deadline;
  readonly resolveRoute?: (route: Route) => Promise<Route | null>;
  readonly expandRoutes?: (tried: ReadonlySet<string>) => Promise<readonly Route[]>;
}

class RequestRun {
  readonly deadline: Deadline;
  private readonly ownsDeadline: boolean;
  private readonly selection: TranscriptionRouteSelection;
  private readonly attribution: UsageAttribution | undefined;
  private readonly resolveRoute?: (route: Route) => Promise<Route | null>;
  private readonly expandRoutes?: (tried: ReadonlySet<string>) => Promise<readonly Route[]>;
  private readonly attempts: AttemptFailure[] = [];
  private readonly scope: (provider: NormalizedProviderConfig, route: Route) => string;
  private readonly keepFailureHint: boolean;
  private failureHint: string | undefined;
  private count = 0;
  private reason: TransitionReason = "unconfigured";

  constructor(
    private readonly config: NormalizedRouterConfig,
    private readonly runtimes: ReadonlyMap<string, RuntimeProvider>,
    private readonly cooldowns: CooldownStore,
    private readonly options: RunControl,
    selection: TranscriptionRouteSelection,
    private readonly enforceChatAllowlist: boolean,
    private readonly emit: (event: RouterEvent) => void,
    private readonly fallback: (event: FallbackEvent) => void,
    private readonly isBudgetBlocked: (provider: ProviderId) => Promise<boolean>,
    private readonly recordUsage: (
      route: Route,
      usage: Usage | undefined,
      attribution: UsageAttribution | undefined,
    ) => Promise<void>,
    runHooks?: RequestRunHooks,
  ) {
    this.selection = selection;
    this.attribution = normalizeUsageAttribution(options.attribution);
    this.resolveRoute = runHooks?.resolveRoute;
    this.expandRoutes = runHooks?.expandRoutes;
    this.scope = runHooks?.scope ?? ((provider, route) => provider.quotaScope?.(route) ?? route.provider);
    this.keepFailureHint = runHooks?.keepFailureHint ?? false;
    if (runHooks?.deadline !== undefined) {
      this.deadline = runHooks.deadline;
      this.ownsDeadline = false;
    } else {
      this.deadline = requestDeadline(options.timeoutMs ?? config.timeoutMs, options.signal);
      this.ownsDeadline = true;
    }
  }

  dispose(): void {
    if (this.ownsDeadline) this.deadline.dispose();
  }

  private check(route?: Route): void { checkDeadline(this.deadline, this.options.signal, route); }

  private async bounded<T>(operation: () => Promise<T>): Promise<T> {
    try {
      const result = await cancellable(operation, this.deadline.signal);
      this.check();
      return result;
    } catch (error) {
      this.check();
      throw error;
    }
  }

  private skip(route: Route, reason: SkipReason): void {
    this.reason = reason;
    this.attempts.push({ route, outcome: "skipped", reason });
    this.emit({ type: "route-skipped", route: safeRoute(route), reason });
  }

  async *candidates(): AsyncGenerator<Candidate> {
    const queue: Route[] = [...this.selection.routes];
    const tried = new Set<string>(queue.map(routeKey));
    let expanded = false;
    let previous: Route | undefined;
    let index = 0;

    while (true) {
      if (index >= queue.length) {
        if (
          !expanded &&
          this.expandRoutes !== undefined &&
          this.count < this.config.policy.maxAttempts
        ) {
          expanded = true;
          const extra = await this.bounded(() => this.expandRoutes!(tried));
          let added = 0;
          for (const candidateRoute of extra) {
            const key = routeKey(candidateRoute);
            if (tried.has(key)) continue;
            tried.add(key);
            queue.push(candidateRoute);
            added += 1;
          }
          if (added > 0) continue;
        }
        break;
      }

      let route = queue[index++]!;
      this.check(route);
      if (this.count >= this.config.policy.maxAttempts) break;
      const provider = this.config.providers.find(entry => entry.id === route.provider)!;
      if (this.enforceChatAllowlist && !matchesModel(route.model, provider.allow)) {
        throw new ModelNotAllowedError(route);
      }
      const runtime = this.runtimes.get(route.provider)!;
      if (this.resolveRoute !== undefined) {
        // Check provider-level eligibility before resolveRoute so an unconfigured, provider-cooled,
        // or budget-blocked server is skipped immediately without a discovery network probe.
        if (!await this.bounded(() => runtime.isConfigured())) {
          if (previous) this.fallback({ from: safeRoute(previous), to: safeRoute(route), reason: this.reason });
          previous = route;
          this.skip(route, "unconfigured");
          if (this.selection.pinned) {
            const env = this.config.env;
            throw new PelenError("auth", {
              route,
              hint: describeMissingCredential(runtime.config, env !== undefined ? { env } : undefined),
            });
          }
          continue;
        }
        if (provider.quotaScope === undefined && await this.bounded(() => this.cooldowns.get(route.provider))) {
          if (previous) this.fallback({ from: safeRoute(previous), to: safeRoute(route), reason: this.reason });
          previous = route;
          this.skip(route, "cooldown");
          continue;
        }
        if (await this.bounded(() => this.isBudgetBlocked(route.provider))) {
          if (previous) this.fallback({ from: safeRoute(previous), to: safeRoute(route), reason: this.reason });
          previous = route;
          this.skip(route, "budget");
          continue;
        }
        const originalKey = routeKey(route);
        const resolved = await this.bounded(() => this.resolveRoute!(route));
        if (resolved === null) continue;
        const resolvedKey = routeKey(resolved);
        if (resolvedKey !== originalKey && tried.has(resolvedKey)) continue;
        tried.add(resolvedKey);
        route = resolved;
        if (previous) this.fallback({ from: safeRoute(previous), to: safeRoute(route), reason: this.reason });
        previous = route;
        const key = provider.quotaScope?.(route) ?? route.provider;
        if (provider.quotaScope !== undefined && await this.bounded(() => this.cooldowns.get(key))) {
          this.skip(route, "cooldown");
          continue;
        }
        yield { route, provider, runtime, key };
        continue;
      }
      if (previous) this.fallback({ from: safeRoute(previous), to: safeRoute(route), reason: this.reason });
      previous = route;
      if (!await this.bounded(() => runtime.isConfigured())) {
        this.skip(route, "unconfigured");
        if (this.selection.pinned) {
          const env = this.config.env;
          throw new PelenError("auth", {
            route,
            hint: describeMissingCredential(runtime.config, env !== undefined ? { env } : undefined),
          });
        }
        continue;
      }
      const key = this.scope(provider, route);
      if (await this.bounded(() => this.cooldowns.get(key))) {
        this.skip(route, "cooldown");
        continue;
      }
      if (await this.bounded(() => this.isBudgetBlocked(route.provider))) {
        this.skip(route, "budget");
        continue;
      }
      yield { route, provider, runtime, key };
    }
    if (this.attempts.length === 0 && this.resolveRoute !== undefined) {
      throw new PelenError("unsupported_capability", { hint: NO_STT_PROVIDER_HINT });
    }
    throw this.exhausted();
  }

  private exhausted(): RoutesExhaustedError {
    return new RoutesExhaustedError(
      this.attempts,
      this.failureHint !== undefined ? { hint: this.failureHint } : undefined,
    );
  }

  async failure(candidate: Candidate, error: unknown, deadline: Deadline): Promise<PelenError> {
    const { route, key } = candidate;
    const normalized = this.options.signal?.aborted
      ? new PelenError("aborted", { route })
      : deadline.remainingMs() <= 0 || this.deadline.remainingMs() <= 0
        ? new PelenError("timeout", { route })
        : error instanceof PelenError
          ? new PelenError(error.code, { route, status: error.status, retryAfterMs: error.retryAfterMs, hint: error.hint })
          : new PelenError("internal", { route });
    if (normalized.code === "unsupported_capability" && isNonResponseFormatCapabilityError(error)) {
      markNonResponseFormatCapabilityError(normalized);
    }
    this.reason = normalized.code;
    if (this.keepFailureHint) this.failureHint = normalized.hint;
    this.attempts.push({ route, outcome: "failed", code: normalized.code });
    this.emit({ type: "attempt-failed", route: safeRoute(route), code: normalized.code });
    if (cooldownReason(normalized.code) && this.config.policy.cooldownOn.includes(normalized.code) && this.deadline.remainingMs() > 0) {
      const hint = normalized.retryAfterMs;
      const duration = Math.min(hint !== undefined && Number.isFinite(hint) && hint >= 0 ? hint : this.config.policy.defaultCooldownMs,
        this.config.policy.maxCooldownMs);
      if (duration > 0) {
        const cooldown: Cooldown = { key, provider: route.provider, until: this.config.clock.now() + duration, reason: normalized.code };
        await this.bounded(() => this.cooldowns.set(cooldown));
        this.emit({ type: "cooldown-set", cooldown: safeCooldown(cooldown) });
      }
    }
    this.check(route);
    return normalized;
  }

  canFallback(error: unknown, route?: Route): boolean {
    this.check(route);
    if (!(error instanceof PelenError)) return false;
    // A Provider answers 404 for a retired or unknown Model, which the next step can still serve.
    if (isModelNotFound(error)) {
      this.reason = error.code;
      return true;
    }
    if (
      error.code === "aborted" ||
      error.code === "model_not_allowed" ||
      error.code === "routes_exhausted" ||
      error.code === "invalid_output" ||
      (error.code === "auth" && this.selection.pinned) ||
      !this.config.policy.fallbackOn.includes(error.code)
    ) {
      return false;
    }
    this.reason = error.code;
    return true;
  }

  async retry(candidate: Candidate, error: PelenError, retries: number): Promise<boolean> {
    const policy = this.config.policy;
    if (retries >= policy.retry.maxRetries || this.count >= policy.maxAttempts || !cooldownReason(error.code)) return false;
    if (await this.bounded(() => this.cooldowns.get(candidate.key))) return false;
    const delay = Math.min(policy.retry.baseDelayMs * 2 ** retries, policy.retry.maxDelayMs, this.deadline.remainingMs());
    if (delay > 0) {
      const signal = this.deadline.signal;
      const clock = this.config.clock;
      await this.bounded(() => clock.sleep !== undefined ? clock.sleep(delay, signal) : new Promise<void>(resolve => {
        const done = (): void => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, delay);
        signal.addEventListener("abort", done, { once: true });
      }));
    }
    this.check(candidate.route);
    return !await this.bounded(() => this.cooldowns.get(candidate.key));
  }

  async recheckCooldown(candidate: Candidate): Promise<void> {
    this.check(candidate.route);
    if (this.count >= this.config.policy.maxAttempts) throw new RoutesExhaustedError(this.attempts);
    if (await this.bounded(() => this.cooldowns.get(candidate.key))) {
      this.skip(candidate.route, "cooldown");
      throw new CooldownSkip();
    }
  }

  start(candidate: Candidate): Deadline {
    this.check(candidate.route);
    if (this.count >= this.config.policy.maxAttempts) throw new RoutesExhaustedError(this.attempts);
    const deadline = createAttemptDeadline(this.deadline, candidate.provider.timeoutMs);
    this.emit({ type: "attempt-start", route: safeRoute(candidate.route), attempt: ++this.count });
    return deadline;
  }

  async prepare(candidate: Candidate, request: CompletionRequest, signal: AbortSignal): Promise<Attempt> {
    if (request.promptCache !== undefined && !isValidPromptCacheOption(request.promptCache)) {
      throw new PelenError("invalid_request", { hint: "Invalid promptCache option." });
    }
    const { route, provider, runtime } = candidate;
    const transport = await cancellable(() => runtime.transportFor(route, provider.kind === "opencode-go" ? { session: request.session } : undefined), signal);
    const headers = mergeHeaders(this.config.headers, provider.headers, request.headers);
    const resolvedPromptCache = resolvePromptCache({
      router: this.config.promptCache,
      provider: provider.promptCache,
      request: request.promptCache,
      requestKey: request.promptCacheKey,
    });
    // The transport owns authentication, only OpenCode Go owns a session, and attribution is local-only.
    const scopedRequest: CompletionRequest = {
      ...request,
      headers,
      promptCache: resolvedPromptCache,
    };
    if (provider.kind !== "opencode-go" || scopedRequest.session === undefined) {
      delete scopedRequest.session;
    }
    if (resolvedPromptCache.mode === "auto" && resolvedPromptCache.key !== undefined) {
      scopedRequest.promptCacheKey = resolvedPromptCache.key;
    } else {
      delete scopedRequest.promptCacheKey;
    }
    delete scopedRequest.attribution;
    return { transport, request: { route, request: scopedRequest, signal, headers } };
  }

  async complete(candidate: Candidate, request: CompletionRequest): Promise<Completion> {
    for (let retries = 0; ; retries++) {
      const deadline = this.start(candidate);
      let failure: PelenError;
      try {
        const { transport, request: prepared } = await this.prepare(candidate, request, deadline.signal);
        const completion = await cancellable(() => transport.complete(prepared), deadline.signal);
        checkDeadline(deadline, this.options.signal, candidate.route);
        const result: Completion = { ...completion, route: candidate.route };
        await this.recordUsage(result.route, result.usage, this.attribution);
        return result;
      } catch (error) {
        failure = await this.failure(candidate, error, deadline);
      } finally {
        deadline.dispose();
      }
      if (!await this.retry(candidate, failure, retries)) throw failure;
    }
  }

  async transcribe(
    candidate: Candidate,
    audio: NormalizedTranscriptionAudio,
  ): Promise<TranscriptionResult> {
    for (let retries = 0; ; retries++) {
      const deadline = this.start(candidate);
      let failure: PelenError;
      try {
        const { route, provider, runtime } = candidate;
        const transport = await cancellable(() => runtime.transportFor(route), deadline.signal);
        if (typeof transport.transcribe !== "function") {
          throw new PelenError("unsupported_capability", {
            route,
            hint: unsupportedTranscriptionHint(provider),
          });
        }
        const headers = mergeHeaders(this.config.headers, provider.headers, this.options.headers);
        const prepared: TranscriptionTransportRequest = {
          route,
          audio: audio.audio,
          mimeType: audio.mimeType,
          filename: audio.filename,
          ...(audio.language !== undefined ? { language: audio.language } : {}),
          ...(audio.prompt !== undefined ? { prompt: audio.prompt } : {}),
          signal: deadline.signal,
          headers,
        };
        const transcription = await cancellable(() => transport.transcribe!(prepared), deadline.signal);
        checkDeadline(deadline, this.options.signal, route);
        const result: TranscriptionResult = { ...transcription, route };
        if (result.usage !== undefined) {
          await this.recordUsage(result.route, result.usage, this.attribution);
        }
        return result;
      } catch (error) {
        failure = await this.failure(candidate, error, deadline);
      } finally {
        deadline.dispose();
      }
      if (!await this.retry(candidate, failure, retries)) throw failure;
    }
  }

  async embed(candidate: Candidate, embedding: PreparedEmbedding): Promise<EmbeddingResult> {
    for (let retries = 0; ; retries++) {
      const deadline = this.start(candidate);
      const { route, provider, runtime } = candidate;
      let failure: PelenError;
      let prepared: EmbeddingTransportRequest | undefined;
      let billed: Usage | undefined;
      let recorded = false;
      try {
        const transport = await cancellable(
          () => runtime.transportFor(route, provider.kind === "opencode-go" ? { protocol: "openai-chat" } : undefined),
          deadline.signal,
        );
        if (typeof transport.embed !== "function") throw unsupportedCapabilityError("embedding", route);
        const sent: EmbeddingTransportRequest = {
          route,
          input: embedding.input,
          ...(embedding.dimensions !== undefined ? { dimensions: embedding.dimensions } : {}),
          signal: deadline.signal,
          headers: mergeHeaders(this.config.headers, provider.headers, this.options.headers),
        };
        prepared = sent;
        const output = await cancellable(() => transport.embed!(sent), deadline.signal);
        billed = output?.usage;
        checkDeadline(deadline, this.options.signal, route);
        const result = finishEmbedding(this.config, embedding, route, output);
        recorded = true;
        await this.recordUsage(route, { ...result.usage, outputTokens: 0 }, this.attribution);
        return result;
      } catch (error) {
        try {
          failure = await this.failure(candidate, error, deadline);
        } finally {
          // The provider bills tokens of a rejected reply or of batches before the failure.
          billed ??= prepared === undefined ? undefined : notedEmbeddingUsage(prepared);
          if (!recorded && billed !== undefined) {
            const recording = this.recordUsage(route, { ...billed, outputTokens: 0 }, this.attribution);
            // A slow ledger must not outlast the Request Deadline or a caller abort.
            await this.bounded(() => recording).catch(() => undefined);
          }
        }
      } finally {
        deadline.dispose();
      }
      if (!await this.retry(candidate, failure, retries)) throw failure;
    }
  }

  async *stream(candidate: Candidate, request: CompletionRequest): AsyncGenerator<StreamEvent> {
    for (let retries = 0; ; retries++) {
      const deadline = this.start(candidate);
      const controller = new AbortController();
      const signal = AbortSignal.any([deadline.signal, controller.signal]);
      let iterator: AsyncIterator<StreamEvent> | undefined;
      let committed = false;
      let failure: PelenError;
      let finished = false;
      let drained = false;
      let usageRecorded = false;
      try {
        const prepared = await this.prepare(candidate, request, signal);
        iterator = prepared.transport.stream(prepared.request)[Symbol.asyncIterator]();
        while (true) {
          const next = await cancellable(() => iterator!.next(), signal);
          checkDeadline(deadline, this.options.signal, candidate.route);
          if (next.done) {
            drained = true;
            finished = true;
            if (committed && !usageRecorded) {
              usageRecorded = true;
              await this.recordUsage(candidate.route, undefined, this.attribution);
            }
            return;
          }
          committed = true;
          if (next.value.type === "finish") {
            finished = true;
            usageRecorded = true;
            deadline.dispose();
            this.dispose();
            await this.recordUsage(candidate.route, next.value.usage, this.attribution);
            yield next.value;
            return;
          }
          yield next.value;
        }
      } catch (error) {
        failure = await this.failure(candidate, error, deadline);
        if (committed) throw failure;
      } finally {
        if (!finished) {
          controller.abort();
        }
        if (!drained) {
          // A non-cooperative iterator may never settle return(); do not wait indefinitely.
          try { Promise.resolve(iterator?.return?.()).catch(() => {}); } catch { /* cleanup */ }
        }
        deadline.dispose();
      }
      if (!await this.retry(candidate, failure, retries)) throw failure;
    }
  }
}

/**
 * Creates a Router from a {@link RouterConfig}; equivalent to `pelen(config)`.
 *
 * @param input - Providers, Ladder, routing policy, stores and hooks.
 * @returns A ready Router.
 * @throws {@link PelenError} with `code` `"configuration"` when the config is invalid: no Providers,
 * duplicate Provider IDs, a default Model outside its Allowlist, an unknown or repeated Ladder
 * entry, embedding routes from different Embedding Spaces, or out-of-range policy, timeout, pricing
 * or budget values.
 * @remarks The default clock uses wall time. The Router resolves credentials at request
 * time using the provided Env Source or the runtime environment. The config is
 * copied, so later mutation does not affect the Router. Without explicit stores the Router owns
 * an in-memory {@link CooldownStore} and {@link UsageLedger}.
 * @example
 * ```ts
 * import { anthropic, createRouter, memoryUsageLedger, opencodeGo } from "@pelen/kit/ai";
 *
 * const router = createRouter({
 *   providers: [
 *     opencodeGo({ defaultModel: "deepseek-v4.1-flash" }),
 *     anthropic({ defaultModel: "claude-sonnet-5-5" }),
 *   ],
 *   fallback: ["opencode-go", "anthropic"],
 *   policy: { maxAttempts: 4, retry: { maxRetries: 1, baseDelayMs: 500, maxDelayMs: 2_000 } },
 *   usage: memoryUsageLedger(),
 *   hooks: { onFallback: (event) => console.warn("fallback", event.reason) },
 * });
 *
 * for await (const event of router.stream({ messages: [{ role: "user", content: "Hi!" }] })) {
 *   if (event.type === "text-delta") process.stdout.write(event.text);
 * }
 * ```
 * @example Inject an Env Source and a Test Clock
 * ```ts
 * import { createRouter, openai } from "@pelen/kit/ai";
 * import { testClock } from "@pelen/kit/testing";
 *
 * const router = createRouter({
 *   providers: [openai({ defaultModel: "gpt-6-luna" })],
 *   env: { OPENAI_API_KEY: "sk-test-example" },
 *   clock: testClock(),
 * });
 * ```
 * @see {@link pelen}
 */
export function createRouter(input: RouterConfig): Router & TextEmbedder {
  const config = normalizeConfig(input);
  const defaults: RouterConfig & UsageDefaults = input;
  // One opaque OpenCode Go default session for this Router's lifetime, shared by
  // every Go registration; never regenerated on retry, fallback, error or call.
  const goDefaults = config.providers.some(provider => provider.kind === "opencode-go")
    ? { defaultSession: globalThis.crypto.randomUUID() }
    : undefined;
  const rateLimitsByProvider = new Map<ProviderId, ProviderRateLimits>();
  const providers = config.providers.map(provider => createRuntimeProvider({
    ...provider,
    headers: mergeHeaders(config.headers, provider.headers),
  }, {
    ...(provider.kind === "opencode-go" ? goDefaults : {}),
    ...(config.env !== undefined ? { env: config.env } : {}),
    onRateLimits: (limits) => {
      rateLimitsByProvider.set(provider.id, limits);
    },
  }));
  const runtimes = new Map(providers.map(provider => [provider.id, provider]));
  const discovery = createProviderDiscovery(runtimes, config.clock);
  const listProviderModels = discovery.listProviderModels;
  const hooks = config.hooks;
  const emit = (event: RouterEvent): void => notify(hooks, (target, payload) => target.onEvent?.(payload), event);
  const fallback = (event: FallbackEvent): void => {
    notify(hooks, (target, payload) => target.onFallback?.(payload), event);
    emit({ type: "fallback", event });
  };
  const cooldowns = protectedStore(config.cooldowns ?? memoryCooldownStore({ now: () => config.clock.now() }), emit, config.clock);
  const usageLedger: UsageLedger = config.usage ?? defaults[implicitUsageLedger] ?? memoryUsageLedger();
  const exposeEmptyUsage = config.usage !== undefined || config.budget !== undefined;
  const effectivePricing: ProviderPricingTable =
    config.pricing !== undefined
      ? { ...DEFAULT_MODEL_PRICING, ...config.pricing }
      : DEFAULT_MODEL_PRICING;
  const isBudgetBlocked = async (providerId: ProviderId): Promise<boolean> => {
    const budget = config.budget;
    if (budget === undefined || budget.mode !== "enforce") {
      return false;
    }
    const hasProviderCap =
      budget.providerCapsUsd !== undefined && Object.hasOwn(budget.providerCapsUsd, providerId);
    const hasTotalCap = budget.totalCapUsd !== undefined;
    if (!hasProviderCap && !hasTotalCap) {
      return false;
    }
    try {
      const [providerSummary, totalSummary] = await Promise.all([
        usageLedger.summary({ provider: providerId }),
        hasTotalCap ? usageLedger.summary() : Promise.resolve(undefined),
      ]);
      const evaluation = evaluateProviderBudget(
        budget,
        providerId,
        providerSummary.estimatedCostUsd,
        totalSummary?.estimatedCostUsd ?? providerSummary.estimatedCostUsd,
      );
      return evaluation.blocked;
    } catch {
      // Usage ledger failures must never block completions.
      return false;
    }
  };
  const recordUsage = async (
    route: Route,
    usage: Usage | undefined,
    attribution: UsageAttribution | undefined,
  ): Promise<void> => {
    const hasInputTokens =
      typeof usage?.inputTokens === "number" &&
      Number.isFinite(usage.inputTokens) &&
      usage.inputTokens >= 0;
    const hasOutputTokens =
      typeof usage?.outputTokens === "number" &&
      Number.isFinite(usage.outputTokens) &&
      usage.outputTokens >= 0;
    const tokensReported = hasInputTokens && hasOutputTokens;
    const inputTokens = hasInputTokens ? usage!.inputTokens! : 0;
    const outputTokens = hasOutputTokens ? usage!.outputTokens! : 0;
    const cachedInputTokens =
      typeof usage?.cachedInputTokens === "number" &&
      Number.isFinite(usage.cachedInputTokens) &&
      usage.cachedInputTokens >= 0
        ? usage.cachedInputTokens
        : undefined;
    const cacheWriteInputTokens =
      typeof usage?.cacheWriteInputTokens === "number" &&
      Number.isFinite(usage.cacheWriteInputTokens) &&
      usage.cacheWriteInputTokens >= 0
        ? usage.cacheWriteInputTokens
        : undefined;
    const { costUsd: estimatedCostUsd, pricingKnown } = resolveUsageCostUsd(
      route.model,
      inputTokens,
      outputTokens,
      effectivePricing,
      cachedInputTokens,
      cacheWriteInputTokens,
    );
    try {
      await usageLedger.record({
        provider: route.provider,
        model: route.model,
        inputTokens,
        outputTokens,
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
        ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
        estimatedCostUsd,
        timestamp: config.clock.now(),
        ...(attribution !== undefined ? { attribution } : {}),
        pricingKnown,
        tokensReported,
      });
    } catch {
      // Usage ledger failures must never disrupt completions or streams.
    }
  };
  const routerUsage = createRouterUsage({
    ledger: usageLedger,
    pricing: effectivePricing,
    ...(config.budget !== undefined ? { budget: config.budget } : {}),
    clock: config.clock,
  });
  const memo: StructuredCapabilityMemo = new Map();
  const runFor = (options: RequestOptions): RequestRun => {
    if (options.promptCache !== undefined && !isValidPromptCacheOption(options.promptCache)) {
      throw new PelenError("invalid_request", { hint: "Invalid promptCache option." });
    }
    return new RequestRun(
      config,
      runtimes,
      cooldowns,
      options,
      selectRoutes(config, options),
      true,
      emit,
      fallback,
      isBudgetBlocked,
      recordUsage,
    );
  };

  async function execute<T>(
    options: RequestOptions,
    operation: (run: RequestRun, candidate: Candidate) => Promise<T>,
    structured = false,
  ): Promise<T> {
    const run = runFor(options);
    try {
      for await (const candidate of run.candidates()) {
        try { return await operation(run, candidate); }
        catch (error) {
          if (error instanceof CooldownSkip) continue;
          if (structured && error instanceof PelenError && error.code === "invalid_request" && !isModelNotFound(error)) throw error;
          if (!run.canFallback(error, candidate.route)) throw error;
        }
      }
      throw new PelenError("internal");
    } finally { run.dispose(); }
  }

  async function runTranscribe(request: TranscriptionRequest): Promise<TranscriptionResult> {
    if (request === null || typeof request !== "object") {
      throw new PelenError("invalid_request", { hint: "Transcription request must be an object." });
    }
    const timeoutMs = request.timeoutMs ?? config.transcription.timeoutMs ?? config.timeoutMs;
    const sharedDeadline = requestDeadline(timeoutMs, request.signal);
    const probedInRun = new Set<ProviderId>();

    try {
      // 1. Validate audio input BEFORE any discovery network requests so invalid payloads fail
      // immediately with zero outbound HTTP calls.
      const audio = await cancellable(() => normalizeTranscriptionAudio(request), sharedDeadline.signal);
      checkDeadline(sharedDeadline, request.signal);

      const resolveCachedView = () => {
        const cachedCatalog = config.providers.flatMap((provider) =>
          resolveProviderTranscriptionCatalog(
            provider,
            config.transcription,
            discovery.getCachedTranscriptionModels(provider.id),
          ),
        );
        const cachedDefaults = new Map<ProviderId, string>();
        const cachedActiveProviders = config.providers.filter((provider) => {
          const entries = cachedCatalog.filter((entry) => entry.provider === provider.id);
          if (entries.length === 0) return false;
          const defaultEntry = entries.find((entry) => entry.default === true) ?? entries[0]!;
          cachedDefaults.set(provider.id, defaultEntry.id);
          return true;
        });

        let derivedRoutes: { readonly provider: ProviderId; readonly model: string }[];
        if (config.transcription.explicitRouteSteps !== undefined) {
          derivedRoutes = [];
          const seen = new Set<string>();
          for (const step of config.transcription.explicitRouteSteps) {
            if (!cachedDefaults.has(step.route.provider)) continue;
            const resolved = {
              provider: step.route.provider,
              model: step.bareProvider
                ? cachedDefaults.get(step.route.provider)!
                : step.route.model,
            };
            const key = routeKey(resolved);
            if (seen.has(key)) continue;
            seen.add(key);
            derivedRoutes.push(resolved);
          }
        } else {
          const nativeFirstCached = [
            ...cachedActiveProviders.filter((p) => p.kind !== "openai-compatible"),
            ...cachedActiveProviders.filter((p) => p.kind === "openai-compatible"),
          ];
          derivedRoutes = nativeFirstCached.map((provider) => ({
            provider: provider.id,
            model: cachedDefaults.get(provider.id)!,
          }));
        }

        return { cachedCatalog, cachedDefaults, derivedRoutes };
      };

      const isUnpinnedAuto =
        request.routes === undefined &&
        request.provider === undefined &&
        request.model === undefined;

      const isProviderDiscoveryEligible = async (
        provider: NormalizedProviderConfig,
      ): Promise<boolean> => {
        const runtime = runtimes.get(provider.id);
        if (runtime === undefined) return false;
        if (!(await cancellable(() => runtime.isConfigured(), sharedDeadline.signal))) return false;
        if (
          provider.quotaScope === undefined &&
          (await cancellable(() => cooldowns.get(provider.id), sharedDeadline.signal)) !== undefined
        ) {
          return false;
        }
        if (await cancellable(() => isBudgetBlocked(provider.id), sharedDeadline.signal)) {
          return false;
        }
        return true;
      };

      // Probe ONLY eligible, unprobed openai-compatible candidate providers (skipping unconfigured,
      // provider-cooled, and budget-blocked servers, and bounding discovery to a sub-deadline when
      // multiple peers exist so one hanging server cannot exhaust the full transcription budget).
      const probeCompatibleProviders = async (targetIds?: readonly ProviderId[]): Promise<void> => {
        const rawCandidates = config.providers.filter(
          (provider) =>
            provider.kind === "openai-compatible" &&
            supportsTranscription(provider) &&
            (config.transcription.restrictedProviders === undefined ||
              config.transcription.restrictedProviders.has(provider.id)) &&
            !probedInRun.has(provider.id) &&
            discovery.getCachedTranscriptionModels(provider.id) === undefined &&
            (targetIds === undefined || targetIds.includes(provider.id)),
        );
        if (rawCandidates.length === 0) return;

        const eligible: NormalizedProviderConfig[] = [];
        for (const candidate of rawCandidates) {
          if (await isProviderDiscoveryEligible(candidate)) {
            eligible.push(candidate);
          }
        }
        if (eligible.length === 0) return;
        for (const candidate of eligible) probedInRun.add(candidate.id);

        const remaining = sharedDeadline.remainingMs();
        if (remaining <= 0) {
          checkDeadline(sharedDeadline, request.signal);
          return;
        }
        const probeBudgetMs =
          eligible.length > 1
            ? Math.max(1, Math.floor(remaining * 0.5))
            : remaining;
        const probeDeadline = requestDeadline(probeBudgetMs, sharedDeadline.signal);
        try {
          await Promise.all(
            eligible.map(async (provider) => {
              try {
                await cancellable(
                  () =>
                    discovery.listProviderTranscriptionModels(provider.id, {
                      signal: probeDeadline.signal,
                    }),
                  probeDeadline.signal,
                );
              } catch (error) {
                if (request.signal?.aborted) throw error;
                // Individual compatible server timeouts degrade cleanly without blocking healthy peers.
              }
            }),
          );
        } finally {
          probeDeadline.dispose();
        }
        checkDeadline(sharedDeadline, request.signal);
      };

      const bareCompatibleSteps = new Set<ProviderId>(
        (config.transcription.explicitRouteSteps ?? [])
          .filter(
            (step) =>
              step.bareProvider &&
              runtimes.get(step.route.provider)?.config.kind === "openai-compatible" &&
              (config.transcription.explicitModelsByProvider.get(step.route.provider)?.length ?? 0) === 0,
          )
          .map((step) => step.route.provider),
      );

      let view = resolveCachedView();

      // If automatic unpinned routing has no routes at all (for example a router with only
      // openai-compatible servers), probe compatible candidates before selection so we either
      // discover real STT models or reject with unsupported_capability.
      if (isUnpinnedAuto && view.derivedRoutes.length === 0) {
        await probeCompatibleProviders();
        view = resolveCachedView();
      }

      // When fallback is explicitly disabled on an unpinned ladder, resolve any leading unprobed
      // bare compatible steps before selectTranscriptionRoutes slices to steps[0] so cold and warm
      // calls pick the same primary route (skipping chat-only servers with 0 STT models).
      if (isUnpinnedAuto && request.fallback === false) {
        while (view.derivedRoutes.length > 0) {
          const first = view.derivedRoutes[0]!;
          if (
            !bareCompatibleSteps.has(first.provider) ||
            probedInRun.has(first.provider) ||
            discovery.getCachedTranscriptionModels(first.provider) !== undefined
          ) {
            break;
          }
          const provider = config.providers.find((entry) => entry.id === first.provider);
          if (provider === undefined || !(await isProviderDiscoveryEligible(provider))) {
            break;
          }
          await probeCompatibleProviders([first.provider]);
          view = resolveCachedView();
        }
      }

      const selection = selectTranscriptionRoutes(config, request, {
        routes: view.derivedRoutes,
        catalog: view.cachedCatalog,
        defaultsByProvider: view.cachedDefaults,
      });

      const explicitModelRouteKey =
        request.model !== undefined && selection.routes.length > 0
          ? routeKey(selection.routes[0]!)
          : undefined;

      // Lazily resolve any bare openai-compatible step immediately before attempting it so chat
      // defaultModels never receive audio (on either cold or warm caches) when live discovery
      // reveals real STT models or confirms 0 STT models, while always preserving explicit models.
      const resolveBareCompatibleStep =
        request.routes === undefined && bareCompatibleSteps.size > 0
          ? async (route: Route): Promise<Route | null> => {
              if (
                (explicitModelRouteKey !== undefined && routeKey(route) === explicitModelRouteKey) ||
                !bareCompatibleSteps.has(route.provider)
              ) {
                return route;
              }
              if (
                !probedInRun.has(route.provider) &&
                discovery.getCachedTranscriptionModels(route.provider) === undefined
              ) {
                await probeCompatibleProviders([route.provider]);
              }
              const provider = config.providers.find((entry) => entry.id === route.provider);
              if (provider === undefined) return null;
              const catalog = resolveProviderTranscriptionCatalog(
                provider,
                config.transcription,
                discovery.getCachedTranscriptionModels(route.provider),
              );
              if (catalog.length === 0) return null;
              const defaultEntry = catalog.find((entry) => entry.default === true) ?? catalog[0]!;
              return { provider: route.provider, model: defaultEntry.id };
            }
          : undefined;

      // For automatic ladders without explicit routes, probe any remaining unprobed
      // openai-compatible ASR servers lazily inside the same RequestRun (preserving maxAttempts,
      // attempt numbering, cooldown/budget checks, and hooks.onFallback) if earlier routes skip
      // or fail.
      const expandCompatibleRoutes =
        isUnpinnedAuto &&
        request.fallback !== false &&
        config.transcription.explicitRouteSteps === undefined
          ? async (tried: ReadonlySet<string>): Promise<readonly Route[]> => {
              await probeCompatibleProviders();
              const refreshed = resolveCachedView();
              return refreshed.derivedRoutes.filter((route) => !tried.has(routeKey(route)));
            }
          : undefined;

      const control: RunControl = {
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
        timeoutMs,
        ...(request.headers !== undefined ? { headers: request.headers } : {}),
        ...(request.attribution !== undefined ? { attribution: request.attribution } : {}),
      };
      const run = new RequestRun(
        config,
        runtimes,
        cooldowns,
        control,
        selection,
        false,
        emit,
        fallback,
        isBudgetBlocked,
        recordUsage,
        {
          deadline: sharedDeadline,
          ...(resolveBareCompatibleStep !== undefined ? { resolveRoute: resolveBareCompatibleStep } : {}),
          ...(expandCompatibleRoutes !== undefined ? { expandRoutes: expandCompatibleRoutes } : {}),
        },
      );
      try {
        for await (const candidate of run.candidates()) {
          try {
            return await run.transcribe(candidate, audio);
          } catch (error) {
            if (error instanceof CooldownSkip) continue;
            if (!run.canFallback(error, candidate.route)) throw error;
          }
        }
        throw new PelenError("internal");
      } finally {
        run.dispose();
      }
    } catch (error) {
      if (request.signal?.aborted) {
        throw new PelenError("aborted");
      }
      if (sharedDeadline.remainingMs() <= 0 && !(error instanceof PelenError)) {
        throw new PelenError("timeout");
      }
      throw error;
    } finally {
      sharedDeadline.dispose();
    }
  }

  async function runEmbed(request: EmbeddingRequest): Promise<EmbeddingResult> {
    const prepared = prepareEmbedding(config, request, (provider) =>
      discovery.getCachedCapabilityModels("embedding", provider));
    const run = new RequestRun(
      config,
      runtimes,
      cooldowns,
      {
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
        timeoutMs: request.timeoutMs ?? config.embedding.timeoutMs ?? config.timeoutMs,
        ...(request.headers !== undefined ? { headers: request.headers } : {}),
        ...(request.attribution !== undefined ? { attribution: request.attribution } : {}),
      },
      { routes: prepared.routes, pinned: prepared.pinned },
      false,
      emit,
      fallback,
      isBudgetBlocked,
      recordUsage,
      {
        // Embedding and chat quotas are separate at every provider, so neither may cool down the other.
        scope: (provider, route) => capabilityScope("embedding", provider, route),
        keepFailureHint: true,
      },
    );
    try {
      for await (const candidate of run.candidates()) {
        try {
          return await run.embed(candidate, prepared);
        } catch (error) {
          if (!run.canFallback(error, candidate.route)) throw error;
        }
      }
      throw new PelenError("internal");
    } finally {
      run.dispose();
    }
  }

  return {
    complete(request) {
      return execute(request, (run, candidate) => run.complete(candidate, request));
    },
    transcribe(request) {
      return runTranscribe(request);
    },
    embed(request) {
      return runEmbed(request);
    },
    async *stream(request) {
      const run = runFor(request);
      try {
        for await (const candidate of run.candidates()) {
          let committed = false;
          try {
            for await (const event of run.stream(candidate, request)) {
              committed = true;
              yield event;
            }
            return;
          } catch (error) {
            if (committed || !run.canFallback(error, candidate.route)) throw error;
          }
        }
      } finally { run.dispose(); }
    },
    completeObject(request) {
      return completeStructured(request, operation => execute(request, (run, candidate) => {
        let attempted = false;
        return operation(candidate.route, async prepared => {
          if (attempted) await run.recheckCooldown(candidate);
          attempted = true;
          return run.complete(candidate, prepared);
        }, run.deadline);
      }, true), memo);
    },
    ladderSettings: {
      validateLadder(ladder) { validateLadder(config, ladder); },
      async listProviderModels(provider, options) {
        if (!config.ladder.includes(provider)) throw new PelenError("invalid_request");
        const result = await listProviderModels(provider, options);
        const { defaultModel, models: declared = [] } = runtimes.get(provider)!.config;
        const known = new Set([defaultModel, ...result.models.map(entry => entry.id)]);
        const missing = config.routes.filter(route => route.provider === provider && !known.has(route.model));
        if (missing.length === 0) return result;
        return {
          ...result,
          models: [
            ...result.models,
            ...missing.map(({ model }) => ({
              ...declared.find(entry => entry.id === model),
              id: model,
              provider,
              allowed: true,
              source: "catalog" as const,
            })),
          ],
        };
      },
    },
    modelSettings: {
      allows: (route) => allowsRoute(runtimes, route),
      listProviderModels,
    },
    transcriptionSettings: {
      status(options) {
        return buildTranscriptionStatus(providers, config, cooldowns, config.clock, options, discovery);
      },
      allows(route) {
        return allowsTranscriptionRoute(config, route, discovery);
      },
    },
    capabilitySettings: createCapabilitySettings({ runtimes: providers, config, cooldowns, discovery }),
    usage: routerUsage,
    listModels(options) { return buildCatalog(providers, { ...options, timeoutMs: options?.timeoutMs ?? config.timeoutMs }, config.routes); },
    async status(options) {
      if (options?.ladder !== undefined) validateLadder(config, options.ladder);
      return buildStatus(
        providers,
        cooldowns,
        { ...options, timeoutMs: options?.timeoutMs ?? config.timeoutMs },
        config.routes,
        {
          usage: usageLedger,
          ...(config.budget !== undefined ? { budget: config.budget } : {}),
          exposeEmptyUsage,
          rateLimits: rateLimitsByProvider,
          now: () => config.clock.now(),
        },
      );
    },
  };
}
