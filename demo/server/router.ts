import { opencodeGo } from "@pelen/kit/ai";
import { buildRouter, type AppEnv } from "./ai/router.ts";
import { openDatabase } from "./db/database.ts";
import { createRedactor } from "./security/redact.ts";

export { createPelenlothRouter, type AppEnv, type AppMode } from "./ai/router.ts";

export async function createRouter(env: AppEnv) {
  const apiKey = env.OPENCODE_API_KEY?.trim() || env.OPENCODE_GO_API_KEY?.trim();
  const go = apiKey ? opencodeGo({ apiKey, defaultModel: "gpt-6-luna" }) : undefined;
  const db = await openDatabase(env.PELENLOTH_DB_PATH);
  return buildRouter(db, env, go, createRedactor(env));
}
