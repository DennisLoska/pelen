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

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalFiniteNumber(value) {
  return value === undefined || (typeof value === "number" && Number.isFinite(value));
}

// Keep the done payload checks in sync with src/chat/protocol.ts.
function isDonePayload({ finishReason, route, usage }) {
  return (
    (finishReason === "stop" || finishReason === "length" || finishReason === "tool_limit") &&
    (route === undefined ||
      (isRecord(route) && typeof route.provider === "string" && typeof route.model === "string")) &&
    (usage === undefined ||
      (isRecord(usage) &&
        isOptionalFiniteNumber(usage.inputTokens) &&
        isOptionalFiniteNumber(usage.outputTokens) &&
        isOptionalFiniteNumber(usage.totalTokens)))
  );
}

/** Asserts a chat SSE response completes with the smoke text and never leaks the canary key. */
export async function assertChatResponse(response, label) {
  const body = await response.text();
  const failure = `${label}: chat SSE round-trip failed`;
  if (body.includes(CANARY_KEY)) throw new Error(`${label}: canary key leaked into a chat response`);
  if (response.status !== 200) throw new Error(`${failure} (status ${response.status})`);

  const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "text/event-stream") throw new Error(`${failure} (expected text/event-stream content-type)`);

  let deltaText = "";
  let sawDone = false;
  for (const frame of body.replaceAll(/\r\n?/g, "\n").split("\n\n")) {
    const data = frame.split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;

    let event;
    try {
      event = JSON.parse(data);
    } catch {
      throw new Error(`${failure} (invalid SSE data)`);
    }
    if (event?.type === "error" || event?.type === "aborted") {
      throw new Error(`${failure} (${event.type} event)`);
    }
    if (sawDone) throw new Error(`${failure} (data event after done)`);
    if (event?.type === "delta" && typeof event.text === "string") deltaText += event.text;
    if (event?.type === "done") {
      if (!isDonePayload(event)) throw new Error(`${failure} (invalid done event)`);
      sawDone = true;
    }
  }

  if (deltaText !== SMOKE_TEXT) throw new Error(`${failure} (unexpected delta text)`);
  if (!sawDone) throw new Error(`${failure} (missing done event)`);
}
