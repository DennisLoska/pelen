import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  anthropic,
  gemini,
  lmstudio,
  openai,
  opencodeGo,
  pelen,
  type PromptTemplate,
  type ProviderConfig,
  type Route,
} from "@pelen/kit/ai";
import { loadPromptDir, openCodeAuthFile } from "@pelen/kit/ai/fs";
import { createSqliteCooldownStore, createSqliteUsageLedger } from "../db/pelen-stores.ts";
import type { SqliteDatabase } from "../db/sqlite.ts";
import type { Redactor } from "../security/redact.ts";
import { createLocalDemoProvider } from "./local-provider.ts";

export type AppEnv = Record<string, string | undefined>;
export type AppMode = "live" | "offline";

/** Models of one aggregate provider have their own quotas, so one cooldown must not skip the others. */
const perModelQuota = ({ provider, model }: Route) => `${provider}/${model}`;

async function loadPrompts() {
  try {
    return await loadPromptDir(fileURLToPath(new URL("../../prompts/", import.meta.url)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return new Map<string, PromptTemplate>();
  }
}

export async function createPelenlothRouter({
  db,
  env,
  redactor,
}: {
  db: SqliteDatabase;
  env: AppEnv;
  redactor?: Redactor;
}) {
  const home = env.HOME || env.USERPROFILE;
  const path = env.OPENCODE_AUTH_FILE || (home && join(home, ".local/share/opencode/auth.json"));
  const credentialSource = openCodeAuthFile({ path });
  const apiKey = env.OPENCODE_API_KEY?.trim() || env.OPENCODE_GO_API_KEY?.trim();
  // Only probe the supplied environment. An isolated env must stay offline even on a developer machine.
  const hasGo = apiKey || (path && (await credentialSource({ kind: "opencode-go", provider: "opencode-go", env })));
  return {
    ...buildRouter(
      db,
      env,
      hasGo ? opencodeGo({ apiKey, credentialSource, defaultModel: "deepseek-v4.1-flash" }) : undefined,
      redactor,
    ),
    prompts: await loadPrompts(),
  };
}

export function buildRouter(
  db: SqliteDatabase,
  env: AppEnv,
  go?: ProviderConfig,
  redactor?: Redactor,
) {
  const providers: ProviderConfig[] = go ? [{ ...go, quotaScope: perModelQuota }] : [];
  if (env.OPENAI_API_KEY?.trim()) providers.push(openai({ defaultModel: "gpt-6.2-sol" }));
  if (env.ANTHROPIC_API_KEY?.trim()) providers.push(anthropic({ defaultModel: "claude-sonnet-5-5" }));
  if (env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim()) {
    providers.push(gemini({ defaultModel: "gemini-3.8-flash" }));
  }
  if (env.LMSTUDIO_BASE_URL?.trim()) {
    providers.push(
      lmstudio({
        baseURL: env.LMSTUDIO_BASE_URL.trim(),
        defaultModel: env.LMSTUDIO_MODEL?.trim() || "local-model",
      }),
    );
  }
  const mode: AppMode = providers.length ? "live" : "offline";
  const local = { ...createLocalDemoProvider(), quotaScope: perModelQuota };
  providers.push(local);
  const activeProviders = providers.map((provider) => provider.id ?? provider.kind);
  const cooldowns = createSqliteCooldownStore(db, { redactor });
  const usageLedger = createSqliteUsageLedger(db);
  const builder = pelen().env(env);
  for (const provider of providers) builder.use(provider);
  const router = builder
    .fallback(...activeProviders)
    .cooldowns(cooldowns)
    .usage(usageLedger)
    .policy({ fallbackOn: ["rate_limited", "provider_unavailable", "timeout", "auth", "unsupported_capability"] })
    .pricing({
      "deepseek-v4.1-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 1.2 },
      "gpt-6-luna": { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6 },
      "gpt-6.2-sol": { inputPerMillionUsd: 2, outputPerMillionUsd: 8 },
      "claude-sonnet-5-5": { inputPerMillionUsd: 3, outputPerMillionUsd: 15 },
      "gemini-3.8-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
      "pelenloth-smart-v1": { inputPerMillionUsd: 0.5, outputPerMillionUsd: 2, cachedInputPerMillionUsd: 0.1 },
      "pelenloth-fast-v1": { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6, cachedInputPerMillionUsd: 0.03 },
    })
    .budget({ totalCapUsd: 25, providerCapsUsd: { openai: 10, anthropic: 10, gemini: 10, "pelenloth-local": 5 }, mode: "warn" })
    .transcription({
      models: [
        {
          provider: local.id,
          id: "pelenloth-stt-fast",
          label: "Pelenloth Local STT Fast",
          description: "Fast deterministic offline demo speech-to-text.",
          default: true,
        },
        {
          provider: local.id,
          id: "pelenloth-stt-accurate",
          label: "Pelenloth Local STT Accurate",
          description: "High-accuracy deterministic offline demo speech-to-text.",
        },
      ],
    })
    // Two builds of one model share an Embedding Space, so they can back each other up on one ladder.
    .embedding({
      models: [
        {
          provider: local.id,
          id: "pelenloth-embed-small",
          label: "Pelenloth Local Embed Small",
          description: "Fast deterministic offline demo embeddings.",
          dimensions: 64,
          default: true,
        },
        {
          provider: local.id,
          id: "pelenloth-embed-small-q8",
          label: "Pelenloth Local Embed Small Q8",
          description: "Quantized build of Embed Small in the same Embedding Space.",
          dimensions: 64,
          space: "pelenloth-embed-small",
        },
        {
          provider: local.id,
          id: "pelenloth-embed-large",
          label: "Pelenloth Local Embed Large",
          description: "Longer vectors in their own Embedding Space; switching needs a new index.",
          dimensions: 256,
        },
      ],
    })
    .image({
      models: [
        {
          provider: local.id,
          id: "pelenloth-image-fast",
          label: "Pelenloth Local Image Fast",
          description: "Fast offline demo image model.",
          default: true,
        },
        {
          provider: local.id,
          id: "pelenloth-image-detailed",
          label: "Pelenloth Local Image Detailed",
          description: "Detailed offline demo image model.",
        },
      ],
    })
    .build();

  const defaultJudgeRoute = { provider: local.id, model: local.defaultModel };
  return { router, mode, activeProviders, cooldowns, usageLedger, defaultJudgeRoute };
}
