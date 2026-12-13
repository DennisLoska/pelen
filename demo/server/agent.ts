import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  defineAgent,
  maxLengthGuardrail,
  piiRedactGuardrail,
  renderPromptTemplate,
  stripThinkTagsGuardrail,
  toolMediaResult,
  type AgentDefinition,
  type ToolMediaItem,
} from "@pelen/kit/ai";
import { loadPromptFile } from "@pelen/kit/ai/fs";
import {
  defaultRouterStreamAdapter,
  toolCustomResult,
  type RouterStreamAdapter,
} from "@pelen/kit/chat/server";
import { zodChatTool } from "@pelen/kit/rpc/server";
import { listSkills } from "@pelen/kit/skills";
import { formatGib, formatPercent } from "@pelen/kit/system";
import type { SystemSampler } from "@pelen/kit/system/server";
import { THEMES } from "@pelen/kit/themes";
import { z } from "zod";
import { DEMO_PROPOSAL_PROMPT, DEMO_START_PROMPT } from "../chat-card-prompts.js";
import { demoJobTool, tools as legacyTools } from "./tools.js";

export { DEMO_PROPOSAL_PROMPT, DEMO_START_PROMPT } from "../chat-card-prompts.js";

const promptsDir = join(dirname(fileURLToPath(import.meta.url)), "prompts");
const assistantPromptPath = join(promptsDir, "assistant.md");

export const demoProposalTool = zodChatTool({
  name: "propose_demo_job",
  description: "Offer to run the example job.",
  input: z.object({}),
  execute: () =>
    toolCustomResult(
      { offered: true },
      [{ type: "custom", id: "proposal", kind: "demo.proposal", data: { label: "Run the example job" } }],
      "Prepared example job",
    ),
});

/**
 * Scripts the proposal and example job turns locally.
 *
 * @param fallback - Adapter used for other prompts. Defaults to the router's stream adapter.
 * @returns A stream adapter that runs the demo tool calls deterministically.
 * @throws The signal's abort reason if a model round starts after the signal was aborted.
 * @example
 * ```ts
 * import type { Router } from "@pelen/kit/ai";
 * import { createChatEngine } from "@pelen/kit/chat/server";
 * import { createDemoCardStreamAdapter, demoProposalTool } from "./agent.js";
 * import { demoJobTool } from "./tools.js";
 *
 * export function createCardChat(router: Router) {
 *   return createChatEngine({
 *     router,
 *     tools: [demoProposalTool, demoJobTool],
 *     streamAdapter: createDemoCardStreamAdapter(),
 *   });
 * }
 * ```
 */
export function createDemoCardStreamAdapter(
  fallback: RouterStreamAdapter = defaultRouterStreamAdapter,
): RouterStreamAdapter {
  return async (options) => {
    options.signal.throwIfAborted();
    let userIndex = options.messages.length - 1;
    while (userIndex >= 0 && options.messages[userIndex]?.role !== "user") {
      userIndex -= 1;
    }
    const user = options.messages[userIndex];
    if (user?.content !== DEMO_PROPOSAL_PROMPT && user?.content !== DEMO_START_PROMPT) {
      return fallback(options);
    }

    const proposal = user.content === DEMO_PROPOSAL_PROMPT;
    const name = proposal ? demoProposalTool.name : demoJobTool.name;
    const id = `${user.id}-${name}`;
    const hasResult = options.messages.slice(userIndex + 1).some(
      message => message.role === "tool" && message.toolCallId === id,
    );
    if (!hasResult) {
      return { text: "", reasoning: "", toolCalls: [{ id, name, args: {} }], finish: "tool_calls" };
    }

    const text = proposal ? "The proposal is ready." : "The example job finished.";
    options.onText(text);
    return { text, reasoning: "", toolCalls: [], finish: "stop" };
  };
}

export interface CreateDemoAgentOptions {
  appName?: string;
  liveMode: boolean;
  sampler: SystemSampler;
}

export function createDemoAgent(options: CreateDemoAgentOptions): AgentDefinition<undefined> {
  const appName = options.appName ?? "pelen Demo";
  let cachedPrompt: Promise<string> | undefined;

  const resolveSystemPrompt = (): Promise<string> => {
    if (cachedPrompt === undefined) {
      const pending = loadPromptFile(assistantPromptPath, { baseDir: promptsDir })
        .then(template =>
          renderPromptTemplate(
            template.body,
            { appName, liveMode: options.liveMode },
            { strict: true },
          ),
        )
        .catch((err: unknown) => {
          if (cachedPrompt === pending) {
            cachedPrompt = undefined;
          }
          throw err;
        });
      cachedPrompt = pending;
    }
    return cachedPrompt;
  };

  const generateDemoAsset = zodChatTool({
    name: "generate_demo_asset",
    description: "Generate a demo visual architecture preview and optional audio chime.",
    input: z.object({
      topic: z.string().min(1).max(160).default("Pelen full-stack architecture"),
      includeAudio: z.boolean().default(false),
    }),
    activityLabel: "Generating demo asset",
    execute: ({ topic, includeAudio }) => {
      const media: ToolMediaItem[] = [
        {
          id: "demo-preview-svg",
          kind: "image",
          url: "/api/demo-assets/pelen-preview.svg",
          alt: `Generated preview for ${topic}`,
          title: "Pelen Architecture Preview",
          mimeType: "image/svg+xml",
          width: 800,
          height: 600,
          meta: { generator: "pelen-demo", format: "SVG" },
        },
        ...(includeAudio
          ? [
              {
                id: "demo-chime-wav",
                kind: "audio" as const,
                url: "/api/demo-assets/ambient-chime.wav",
                title: "Pelen Studio Chime",
                mimeType: "audio/wav",
                durationSec: 1.2,
                meta: { format: "WAV", sampleRate: "16 kHz" },
              },
            ]
          : []),
      ];

      return toolMediaResult(
        {
          topic,
          assetsCreated: media.length,
          assetUrls: media.map(item => item.url),
        },
        media,
        `Generated ${media.length} demo ${media.length === 1 ? "asset" : "assets"}`,
      );
    },
  });

  const readHostTelemetry = zodChatTool({
    name: "read_host_telemetry",
    description: "Sample live CPU, memory, GPU, and disk telemetry from the demo host.",
    input: z.object({}),
    activityLabel: "Reading host telemetry",
    execute: async () => {
      const snapshot = await options.sampler.sample();
      return {
        platform: snapshot.platform,
        cpuUsage: formatPercent(snapshot.cpu.usagePercent),
        cores: snapshot.cpu.cores.length,
        memoryUsed: formatGib(snapshot.memory.usedBytes),
        memoryTotal: formatGib(snapshot.memory.totalBytes),
        gpus: snapshot.gpus.length,
        disks: snapshot.disks.length,
      };
    },
    summarize: result => `CPU ${result.cpuUsage} · RAM ${result.memoryUsed} / ${result.memoryTotal}`,
  });

  const searchDocsTool = legacyTools.find(tool => tool.name === "search_pelen_docs")!;
  const searchPelenDocs = zodChatTool({
    name: "search_pelen_docs",
    description: "Search the local pelen documentation snippets.",
    input: z.object({
      query: z.string().trim().min(1).max(200),
    }),
    activityLabel: ({ query }) => `Searching docs for "${query.slice(0, 32)}"`,
    execute: async ({ query }) =>
      searchDocsTool.execute(
        { query },
        { ctx: undefined, signal: new AbortController().signal, toolCallId: "agent-search" },
      ),
    summarize: result => `${Array.isArray(result) ? result.length : 0} results`,
  });

  const getServerTime = zodChatTool({
    name: "get_server_time",
    description: "Get the current ISO-8601 server timestamp.",
    input: z.object({}),
    activityLabel: "Checking server clock",
    execute: () => ({ now: new Date().toISOString() }),
    summarize: result => result.now,
  });

  const runDemoCheck = zodChatTool({
    name: "run_demo_check",
    description: "Verify the installed pelen themes and packaged agent skills.",
    input: z.object({}),
    activityLabel: "Running demo diagnostics",
    execute: () => ({ ok: true, themes: THEMES.length, skills: listSkills().length }),
    summarize: result => `${result.themes} themes · ${result.skills} skills`,
  });

  return defineAgent<undefined>({
    name: "pelen-demo-assistant",
    description: "Full-stack pelen reference assistant with typed tools and guardrails.",
    systemPrompt: resolveSystemPrompt,
    tools: [
      demoProposalTool,
      generateDemoAsset,
      readHostTelemetry,
      searchPelenDocs,
      getServerTime,
      runDemoCheck,
    ],
    guardrails: {
      input: [maxLengthGuardrail(8_000), piiRedactGuardrail()],
      output: [stripThinkTagsGuardrail()],
    },
    maxToolSteps: 4,
  });
}
