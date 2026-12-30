import { snapshotConfig } from "./config.js";
import type { EnvSource } from "./env.js";
import { snapshotPromptCacheOption } from "./prompt-cache.js";
import type {
  Clock,
  CooldownStore,
  EmbeddingConfig,
  ImageConfig,
  PromptCacheOption,
  ProviderConfig,
  ProviderId,
  Route,
  Router,
  RouterBuilder,
  RouterConfig,
  RouterHooks,
  RoutingPolicy,
  TextEmbedder,
  TranscriptionConfig,
} from "./types.js";
import type { BudgetPolicy, ProviderPricingTable, UsageLedger } from "./usage/types.js";

export function createBuilder(create: (config: RouterConfig) => Router & TextEmbedder): RouterBuilder {
  const providers: ProviderConfig[] = [];
  let fallbackOrder: RouterConfig["fallback"];
  let routingPolicy: Partial<RoutingPolicy> | undefined;
  let cooldownStore: CooldownStore | undefined;
  let usageLedger: UsageLedger | undefined;
  let pricingTable: ProviderPricingTable | undefined;
  let budgetPolicy: BudgetPolicy | undefined;
  let timeoutMs: number | undefined;
  let sharedHeaders: HeadersInit | undefined;
  let routerHooks: RouterHooks | undefined;
  let routerClock: Clock | undefined;
  let envSource: EnvSource | undefined;
  let transcriptionConfig: TranscriptionConfig | undefined;
  let embeddingConfig: EmbeddingConfig | undefined;
  let imageConfig: ImageConfig | undefined;
  let promptCacheOption: PromptCacheOption | undefined;

  const builder: RouterBuilder = {
    use(provider: ProviderConfig): RouterBuilder {
      const [snapshot] = snapshotConfig({ providers: [provider] }).providers;
      if (snapshot !== undefined) {
        providers.push(snapshot);
      }
      return builder;
    },

    fallback(...steps: (ProviderId | Route)[]): RouterBuilder {
      fallbackOrder = snapshotConfig({ providers: [], fallback: steps }).fallback;
      return builder;
    },

    policy(policy: Partial<RoutingPolicy>): RouterBuilder {
      if (routingPolicy === undefined) {
        routingPolicy = {
          ...policy,
          ...(policy.fallbackOn !== undefined ? { fallbackOn: [...policy.fallbackOn] } : {}),
          ...(policy.cooldownOn !== undefined ? { cooldownOn: [...policy.cooldownOn] } : {}),
          ...(policy.retry !== undefined ? { retry: { ...policy.retry } } : {}),
        };
      } else {
        routingPolicy = {
          ...routingPolicy,
          ...policy,
          ...(policy.fallbackOn !== undefined ? { fallbackOn: [...policy.fallbackOn] } : {}),
          ...(policy.cooldownOn !== undefined ? { cooldownOn: [...policy.cooldownOn] } : {}),
          ...(policy.retry !== undefined
            ? { retry: { ...routingPolicy.retry, ...policy.retry } }
            : {}),
        };
      }
      return builder;
    },

    cooldowns(store: CooldownStore): RouterBuilder {
      cooldownStore = store;
      return builder;
    },

    usage(ledger: UsageLedger): RouterBuilder {
      usageLedger = ledger;
      return builder;
    },

    pricing(table: ProviderPricingTable): RouterBuilder {
      pricingTable = snapshotConfig({ providers: [], pricing: table }).pricing;
      return builder;
    },

    budget(policy: BudgetPolicy): RouterBuilder {
      budgetPolicy = snapshotConfig({ providers: [], budget: policy }).budget;
      return builder;
    },

    timeout(ms: number): RouterBuilder {
      timeoutMs = ms;
      return builder;
    },

    headers(headers: HeadersInit): RouterBuilder {
      sharedHeaders = snapshotConfig({ providers: [], headers }).headers;
      return builder;
    },

    hooks(hooks: RouterHooks): RouterBuilder {
      routerHooks = hooks;
      return builder;
    },

    clock(clock: Clock): RouterBuilder {
      routerClock = clock;
      return builder;
    },

    env(source: EnvSource): RouterBuilder {
      envSource = source;
      return builder;
    },

    transcription(config: TranscriptionConfig): RouterBuilder {
      transcriptionConfig = snapshotConfig({ providers: [], transcription: config }).transcription;
      return builder;
    },

    embedding(config: EmbeddingConfig): RouterBuilder {
      embeddingConfig = snapshotConfig({ providers: [], embedding: config }).embedding;
      return builder;
    },

    image(config: ImageConfig): RouterBuilder {
      imageConfig = snapshotConfig({ providers: [], image: config }).image;
      return builder;
    },

    promptCache(option: PromptCacheOption): RouterBuilder {
      promptCacheOption = snapshotPromptCacheOption(option);
      return builder;
    },

    build(): Router & TextEmbedder {
      const draft: RouterConfig = {
        providers,
      };

      if (fallbackOrder !== undefined) {
        draft.fallback = fallbackOrder;
      }
      if (routingPolicy !== undefined) {
        draft.policy = routingPolicy;
      }
      if (cooldownStore !== undefined) {
        draft.cooldowns = cooldownStore;
      }
      if (usageLedger !== undefined) {
        draft.usage = usageLedger;
      }
      if (pricingTable !== undefined) {
        draft.pricing = pricingTable;
      }
      if (budgetPolicy !== undefined) {
        draft.budget = budgetPolicy;
      }
      if (timeoutMs !== undefined) {
        draft.timeoutMs = timeoutMs;
      }
      if (sharedHeaders !== undefined) {
        draft.headers = sharedHeaders;
      }
      if (routerHooks !== undefined) {
        draft.hooks = routerHooks;
      }
      if (routerClock !== undefined) {
        draft.clock = routerClock;
      }
      if (envSource !== undefined) {
        draft.env = envSource;
      }
      if (transcriptionConfig !== undefined) {
        draft.transcription = transcriptionConfig;
      }
      if (embeddingConfig !== undefined) {
        draft.embedding = embeddingConfig;
      }
      if (imageConfig !== undefined) {
        draft.image = imageConfig;
      }
      if (promptCacheOption !== undefined) {
        draft.promptCache = promptCacheOption;
      }

      return create(snapshotConfig(draft));
    },
  };

  return builder;
}
