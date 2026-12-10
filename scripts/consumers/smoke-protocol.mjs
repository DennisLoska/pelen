// Smoke chat protocol shared by the Runtime consumers and the host-side edge
// check in `scripts/lib/runtime-consumers.mjs`. Imports no `@pelen/kit`
// specifier, so the host can load it straight from the repository.
import { CANARY_KEY } from "./canary.mjs";

/**
 * Packages a Runtime consumer installs besides the tarball (`openai` plus the
 * optional RPC peers); import-graph walks stop at them instead of descending.
 */
export const CONSUMER_STOP_PACKAGES = Object.freeze(["openai", "zod", "@trpc/server", "@trpc/client"]);

/** Assistant text the canned OpenAI endpoint streams back. */
export const SMOKE_TEXT = "smoke-ok";

/** `RequestInit` for a minimal chat POST. */
export function chatRequestInit() {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: { content: "hi" } }),
  };
}

/** Asserts a chat SSE response carries the smoke text and never the canary key. */
export async function assertChatResponse(response, label) {
  const body = await response.text();
  if (response.status !== 200 || !body.includes(`"text":"${SMOKE_TEXT}"`)) {
    throw new Error(`${label}: chat SSE round-trip failed (status ${response.status})`);
  }
  if (body.includes(CANARY_KEY)) throw new Error(`${label}: canary key leaked into a chat response`);
}
