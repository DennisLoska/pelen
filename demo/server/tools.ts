import type { ChatTool } from "@pelen/kit/chat/server";
import { THEMES } from "@pelen/kit/themes";
import { listSkills } from "@pelen/kit/skills";

const snippets = [
  "@pelen/kit: quota-aware LLM routing with provider fallback.",
  "@pelen/kit/ai: configure providers, models, and cooldown stores.",
  "@pelen/kit/themes: Tokyo Night, Rosé Pine, and Light palettes with Tailwind v4.",
  "@pelen/kit/chat: isomorphic SSE parser, reducer, and streaming protocol.",
  "@pelen/kit/chat/server: Fetch-standard Chat Handler and memory session store.",
  "@pelen/kit/ui: accessible SolidJS primitives and application layouts.",
  "@pelen/kit/skills: packaged instructions for coding agents.",
  "ChatSidebar: horizontally resizable assistant drawer with persistent width.",
  "ChatComposer: single-row input with file attachment and dictation hooks.",
  "AiSettingsPanel: model selection, overrides, and provider status.",
  "ChatLauncher: floating button opening a shared chat surface.",
  "ChatPanel: thread and composer driven by createPelenChat.",
];

const MAX_SEARCH_QUERY_LENGTH = 200;

function waitForJobStep(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, 180);

    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export const demoJobTool: ChatTool<undefined> = {
  name: "run_example_job",
  description: "Run the example job and publish its progress.",
  parameters: { type: "object", properties: {} },
  async execute(_args, { signal, emitCustomPart }) {
    for (const pct of [0, 25, 60, 100]) {
      if (pct > 0) {
        await waitForJobStep(signal);
      }
      if (signal.aborted || !emitCustomPart?.({ type: "custom", id: "job", kind: "demo.job", data: { pct } })) {
        return { completed: false };
      }
    }
    return { completed: true };
  },
  summarize(result) {
    const completed = typeof result === "object" && result !== null && "completed" in result && result.completed === true;
    return completed ? "Example job complete" : "Example job stopped";
  },
};

export const tools: ChatTool<undefined>[] = [
  {
    name: "search_pelen_docs",
    description: "Search the local pelen documentation snippets.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", minLength: 1, maxLength: MAX_SEARCH_QUERY_LENGTH } },
      required: ["query"],
      additionalProperties: false,
    },
    execute(args) {
      if (typeof args !== "object" || args === null || Array.isArray(args)) {
        throw new Error("Invalid search query");
      }
      const query = "query" in args ? args.query : undefined;
      if (typeof query !== "string" || query.trim().length === 0 || query.length > MAX_SEARCH_QUERY_LENGTH) {
        throw new Error("Invalid search query");
      }
      const terms = query.toLowerCase().match(/[\w/-]+/g) ?? [];
      return snippets.map(text => ({ text, score: terms.filter(term => text.toLowerCase().includes(term)).length }))
        .filter(hit => hit.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(hit => hit.text);
    },
    summarize: result => `${Array.isArray(result) ? result.length : 0} results`,
  },
  {
    name: "get_server_time",
    description: "Get the current server time.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ now: new Date().toISOString() }),
  },
  {
    name: "run_demo_check",
    description: "Check the installed themes and packaged skills.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ ok: true, themes: THEMES.length, skills: listSkills().length }),
  },
];
