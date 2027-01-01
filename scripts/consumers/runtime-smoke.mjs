// Runtime-neutral smoke checks shared by the edge, Bun and Deno consumers.
// Imports only web Entry Points and uses Web APIs only (no `node:*`, no
// `process`, no `Buffer`). The canned OpenAI fetch never touches the network
// and only accepts the fake `CANARY_KEY`.
import { createRouter, custom, memoryCooldownStore, openai, readEnv } from "@pelen/kit/ai";
import { createChatEngine, createChatHandler, memoryAttachmentStore, memorySessionStore } from "@pelen/kit/chat/server";
import { createEvalEngine, createEvalHandler, memoryEvalStore } from "@pelen/kit/eval/server";
import { assetEmbeddingText, parseAssetMetadata, serializeAssetMetadata } from "@pelen/kit/media";
import { createPelenServer, evalFeature } from "@pelen/kit/server";
import { createSystemHandler, createSystemSampler } from "@pelen/kit/system/server";
import { createTestRouter, expectRoutes, reply, scriptedProvider } from "@pelen/kit/testing";
import { CANARY_KEY } from "./canary.mjs";
import { SMOKE_TEXT, assertChatResponse, chatRequestInit } from "./smoke-protocol.mjs";

export { assertChatResponse, chatRequestInit } from "./smoke-protocol.mjs";

const chunk = (delta, finishReason) =>
  `data: ${JSON.stringify({ id: "chatcmpl-smoke", object: "chat.completion.chunk", created: 0, model: "gpt-smoke", choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
const STREAM_BODY = `${chunk({ role: "assistant", content: SMOKE_TEXT }, null)}${chunk({}, "stop")}data: [DONE]\n\n`;
const COMPLETION_BODY = JSON.stringify({
  id: "chatcmpl-smoke",
  object: "chat.completion",
  created: 0,
  model: "gpt-smoke",
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: SMOKE_TEXT } }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
});

/** Canned OpenAI endpoint: 401 unless the canary key is sent; SSE for stream requests. */
export function cannedOpenAIFetch() {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.headers.get("authorization") !== `Bearer ${CANARY_KEY}`) {
      return new Response(JSON.stringify({ error: { message: "invalid key" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    const payload = await request.json();
    return payload.stream === true
      ? new Response(STREAM_BODY, { status: 200, headers: { "content-type": "text/event-stream" } })
      : new Response(COMPLETION_BODY, { status: 200, headers: { "content-type": "application/json" } });
  };
}

/** Router with one OpenAI provider wired to the canned fetch; `env` is the Env Source. */
export function createSmokeRouter({ env } = {}) {
  return createRouter({
    providers: [openai({ defaultModel: "gpt-smoke", fetch: cannedOpenAIFetch() })],
    cooldowns: memoryCooldownStore(),
    ...(env !== undefined ? { env } : {}),
  });
}

/** Fetch-standard chat handler over the smoke router and an in-memory session store. */
export function createSmokeChatHandler(options = {}) {
  return createChatHandler({ router: createSmokeRouter(options), store: memorySessionStore(), heartbeatMs: 0 });
}

const SNAPSHOT = {
  timestamp: 1_700_000_000_000,
  platform: "linux",
  uptimeSec: 60,
  cpu: { usagePercent: 10, cores: [10], loadAvg: [0.1, 0.1, 0.1] },
  memory: {
    totalBytes: 8 * 1024 ** 3,
    usedBytes: 4 * 1024 ** 3,
    freeBytes: 4 * 1024 ** 3,
    cachedBytes: 0,
    swapTotalBytes: 0,
    swapUsedBytes: 0,
  },
  gpus: [],
  disks: [],
};

/** Runs every Web-standard smoke check; throws on the first failure. */
export async function runRuntimeSmoke({ label, env = { OPENAI_API_KEY: CANARY_KEY } }) {
  const checks = [];
  if (readEnv("OPENAI_API_KEY", { OPENAI_API_KEY: ` ${CANARY_KEY} ` }) !== CANARY_KEY) {
    throw new Error(`${label}: readEnv record failed`);
  }
  if (readEnv("KV", { KV: { get() { return null; } } }) !== undefined) {
    throw new Error(`${label}: readEnv returned a binding`);
  }
  checks.push("readEnv");

  const completion = await createSmokeRouter({ env }).complete({ messages: [{ role: "user", content: "hi" }] });
  if (completion.text !== SMOKE_TEXT) throw new Error(`${label}: router.complete failed`);
  if (JSON.stringify(completion).includes(CANARY_KEY)) {
    throw new Error(`${label}: canary key leaked into a completion`);
  }
  checks.push("router.complete");

  const rig = createTestRouter({ providers: [scriptedProvider("openai", [reply.text(SMOKE_TEXT)])] });
  const result = await rig.router.complete({ messages: [{ role: "user", content: "hi" }] });
  expectRoutes(result).toHaveSucceededOn("openai");
  rig.verify();
  checks.push("testing");

  const sidecar = serializeAssetMetadata({
    schema: "pelen/media",
    version: 1,
    kind: "image",
    file: { name: "fox.png", mediaType: "image/png", bytes: 1, sha256: null },
    createdAt: null,
    content: { title: "Fox" },
    provenance: { type: "unknown" },
    rights: { license: null, statement: null },
    quality: { verdict: "unreviewed" },
    media: { width: 1, height: 1, transparent: null, animated: false },
    writers: [{ kind: "unknown", name: null, fields: ["content.title"] }],
    extensions: { smoke: { kept: true } },
  });
  const asset = parseAssetMetadata(JSON.parse(sidecar));
  if (asset.extensions?.smoke?.kept !== true || assetEmbeddingText(asset) !== "Fox") {
    throw new Error(`${label}: media metadata round-trip failed`);
  }
  checks.push("media");

  await assertChatResponse(
    await createSmokeChatHandler({ env })(new Request("http://127.0.0.1/api/chat", chatRequestInit())),
    label,
  );
  checks.push("chat SSE");

  const attStore = memoryAttachmentStore();
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89,
  ]);
  const storedAtt = await attStore.put("smoke-user", {
    name: "pixel.png",
    mimeType: "image/png",
    bytes: pngBytes,
  });
  let hydratedImageCount = 0;
  const attRouter = createRouter({
    providers: [
      custom({
        id: "att-smoke",
        defaultModel: "mock",
        transport: {
          async complete({ route }) {
            return { route, text: SMOKE_TEXT, toolCalls: [], finishReason: "stop" };
          },
          async *stream({ route, request }) {
            for (const msg of request.messages) {
              if (Array.isArray(msg.content)) {
                for (const part of msg.content) {
                  if (
                    part.type === "image" &&
                    part.mediaType === "image/png" &&
                    part.source.type === "base64" &&
                    part.source.data.length > 0
                  ) {
                    hydratedImageCount += 1;
                  }
                }
              }
            }
            yield { type: "start", route };
            yield { type: "text-delta", text: SMOKE_TEXT };
            yield { type: "finish", route, reason: "stop" };
          },
        },
      }),
    ],
    cooldowns: memoryCooldownStore(),
  });
  const attEngine = createChatEngine({
    router: attRouter,
    store: memorySessionStore({ principal: (ctx) => ctx }),
    attachments: { principal: (ctx) => ctx, store: attStore },
  });
  const attEvents = [];
  for await (const event of attEngine.streamTurn("smoke-user", {
    message: {
      content: "Describe this pixel.",
      attachments: [
        {
          id: storedAtt.id,
          name: storedAtt.name,
          mimeType: storedAtt.mimeType,
          size: storedAtt.size,
          url: `/api/chat/attachments/${storedAtt.id}`,
        },
      ],
    },
  })) {
    attEvents.push(event);
  }
  if (
    hydratedImageCount !== 1 ||
    !attEvents.some((event) => event.type === "delta" && event.text === SMOKE_TEXT) ||
    !attEvents.some((event) => event.type === "done")
  ) {
    throw new Error(`${label}: attachment hydration smoke failed (hydrated=${hydratedImageCount})`);
  }
  checks.push("chat attachments");

  // {"name":""} = 11 bytes + 26 × "é" (52) + "a" (1) = 64 bytes exactly.
  const engine = createEvalEngine({ store: memoryEvalStore() });
  const evalHandler = createEvalHandler({
    engine,
    basePath: "/api/eval",
    maxBodyBytes: 64,
  });
  const post = (suffix) =>
    evalHandler(
      new Request("http://127.0.0.1/api/eval/datasets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `${"é".repeat(26)}a${suffix}` }),
      }),
    );
  const atCap = await post("");
  const overCap = await post("a");
  if (atCap.status >= 300 || overCap.status !== 413) {
    throw new Error(`${label}: eval body cap failed (${atCap.status}/${overCap.status})`);
  }
  checks.push("eval body cap");

  const server = createPelenServer({ eval: evalFeature({ engine }) });
  const datasets = await server.fetch(new Request("http://127.0.0.1/api/eval/datasets"));
  if (datasets.status !== 200 || !JSON.stringify(await datasets.json()).includes("é".repeat(26))) {
    throw new Error(`${label}: Pelen Server did not return the dataset created through the eval handler`);
  }
  checks.push("Pelen Server eval");

  const systemHandler = createSystemHandler({
    sampler: createSystemSampler({ probe: { sample: async () => SNAPSHOT }, minIntervalMs: 0 }),
  });
  const systemResponse = await systemHandler(new Request("http://127.0.0.1/api/system"));
  const systemJson = await systemResponse.json();
  if (systemResponse.status !== 200 || systemJson.cpu?.usagePercent !== 10) {
    throw new Error(`${label}: system handler failed`);
  }
  checks.push("system handler");
  return { checks };
}
