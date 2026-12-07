import type { AiModelOverride, AiSettingsSnapshot, ChatRequest, ChatSessionSummary, ScriptStep, UiMessage } from "pelen/chat";
import { scriptedReply, scriptedTransport } from "pelen/chat";
import type { SystemSnapshot } from "pelen/system";
import { createPelenChat, type ImageViewerItem, type MediaCardItem, type PelenChat, type SequenceSnapshot } from "pelen/ui";

/** Static AI Settings Snapshot for browser-only previews (no endpoint, no keys). */
export const demoSnapshot: AiSettingsSnapshot = {
  source: "defaults",
  effective: { provider: "anthropic", model: "claude-sonnet-4-5" },
  override: null,
  ladder: ["anthropic", "openai", "opencode-go"],
  providers: [
    { id: "anthropic", label: "Anthropic", state: "ready", ladderIndex: 0 },
    {
      id: "openai",
      label: "OpenAI",
      state: "cooldown",
      cooldownUntil: new Date(Date.now() + 18 * 60_000).toISOString(),
      ladderIndex: 1,
    },
    { id: "opencode-go", label: "OpenCode Go", state: "ready", ladderIndex: 2 },
    { id: "lmstudio", label: "LM Studio", state: "unconfigured" },
  ],
  catalog: [
    { provider: "anthropic", model: "claude-sonnet-4-5", label: "Claude Sonnet 4.5", capabilities: ["vision", "tools", "json"] },
    { provider: "anthropic", model: "claude-haiku-4-5", label: "Claude Haiku 4.5", capabilities: ["vision", "tools"] },
    { provider: "openai", model: "gpt-5", label: "GPT-5", capabilities: ["vision", "tools", "json"] },
    { provider: "openai", model: "gpt-5-mini", label: "GPT-5 mini", capabilities: ["tools", "json"] },
    { provider: "opencode-go", model: "glm-5", label: "GLM-5", capabilities: ["tools"] },
    { provider: "opencode-go", model: "kimi-k2", label: "Kimi K2", capabilities: ["tools", "json"] },
  ],
  quickPicks: [
    {
      id: "balanced",
      label: "Balanced",
      description: "Great default for chat and tools",
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      capabilities: ["vision", "tools", "json"],
    },
    {
      id: "fast",
      label: "Fast",
      description: "Low latency, low cost",
      provider: "openai",
      model: "gpt-5-mini",
      capabilities: ["tools", "json"],
    },
    {
      id: "open",
      label: "Open weights",
      description: "Routed through OpenCode Go",
      provider: "opencode-go",
      model: "glm-5",
      capabilities: ["tools"],
    },
  ],
  updatedAt: new Date().toISOString(),
};

/** Applies a Model Override to a snapshot locally, mimicking `createAiSettingsHandler`. */
export function withOverride(snapshot: AiSettingsSnapshot, override: AiModelOverride | null): AiSettingsSnapshot {
  return {
    ...snapshot,
    source: override ? "override" : "defaults",
    override,
    effective: override ?? demoSnapshot.effective,
    updatedAt: new Date().toISOString(),
  };
}

const REPLIES: { match: RegExp; steps: (req: ChatRequest) => ScriptStep[] }[] = [
  {
    match: /theme|color|dark|light/i,
    steps: () =>
      scriptedReply(
        "pelen ships **18 built-in themes** (3 core + 10 Omarchy + 5 editorial palettes), including Tokyo Night, Rosé Pine, Light, Catppuccin, Nord, Gallery, Atelier, and Obsidian. Every component uses Semantic Tokens like `bg-card` and `text-muted-foreground`, so switching themes is a single `setTheme(\"gallery\")` call.\n\nTry the theme switcher in the header!",
        { statusLabel: "Reading theme docs…", chunkSize: 5 },
      ),
  },
  {
    match: /router|fallback|provider|model|quota/i,
    steps: () =>
      scriptedReply(
        "The `pelen/ai` router walks a **fallback ladder**. When a provider hits a rate limit it goes into cooldown and the next route answers:\n\n```ts\nconst router = pelen()\n  .use(anthropic({ defaultModel: \"claude-sonnet-4-5\" }))\n  .use(openai({ defaultModel: \"gpt-5-mini\" }))\n  .fallback(\"anthropic\", \"openai\")\n  .build();\n```",
        {
          statusLabel: "Checking provider status…",
          chunkSize: 6,
          toolCall: {
            id: "call_status",
            name: "get_provider_status",
            args: { providers: ["anthropic", "openai"] },
            summary: "anthropic ready · openai cooling down",
          },
        },
      ),
  },
];

/** Deterministic, backend-free assistant used by every live chat preview on the site. */
export function demoScript(req: ChatRequest): ScriptStep[] {
  const content = req.message.content.trim();
  const reply = REPLIES.find((candidate) => candidate.match.test(content));
  if (reply) return reply.steps(req);
  return scriptedReply(
    `You said: “${content}”.\n\nThis preview runs on \`scriptedTransport\`, so it needs **no backend and no API keys**. In your app, swap in \`sseTransport({ url: "/api/chat" })\` pointed at \`createChatHandler\`.`,
    {
      statusLabel: "Thinking…",
      reasoning: "The user is exploring the docs preview; explain how scripted transports work.",
      chunkSize: 5,
    },
  );
}

export const demoSuggestions = ["How do themes work?", "Explain the fallback router", "Say hello"];

/** Creates a fresh scripted chat controller. Call it once per component instance. */
export function createDemoChat(initialMessages?: UiMessage[]): PelenChat {
  return createPelenChat({
    transport: scriptedTransport({ script: demoScript, speed: 1, seed: 7 }),
    initialMessages,
  });
}

const now = Date.now();

export const demoMessages: UiMessage[] = [
  {
    id: "demo-u1",
    role: "user",
    status: "done",
    createdAt: now - 60_000,
    parts: [{ type: "text", text: "Which provider answered my last request?" }],
  },
  {
    id: "demo-a1",
    role: "assistant",
    status: "done",
    createdAt: now - 58_000,
    parts: [
      { type: "reasoning", text: "Look up the latest route in the router status." },
      {
        type: "tool",
        id: "call_1",
        name: "get_route",
        args: { requestId: "req_42" },
        status: "done",
        summary: "anthropic / claude-sonnet-4-5",
      },
      {
        type: "text",
        text: "Your last request was answered by **Anthropic** (`claude-sonnet-4-5`). OpenAI is cooling down for another 18 minutes, so the router skipped it.",
      },
    ],
  },
];

export const demoSessions: ChatSessionSummary[] = [
  { id: "s1", title: "Pricing questions", updatedAt: now - 5 * 60_000, messageCount: 6 },
  { id: "s2", title: "Deploying the chat handler to Bun", updatedAt: now - 3 * 3_600_000, messageCount: 14 },
  { id: "s3", title: "Theme tokens for charts", updatedAt: now - 26 * 3_600_000, messageCount: 4 },
];

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

/** Builds a realistic mock SystemSnapshot offset slightly by sample index (zero network calls). */
export function makeDemoSystemSnapshot(tick = 0): SystemSnapshot {
  const wave = Math.sin(tick * 0.7);
  const cpuUsage = Math.round((38 + wave * 14) * 10) / 10;
  const gpuUtil = Math.round((62 + Math.cos(tick * 0.6) * 18) * 10) / 10;
  const ramUsedGib = 18.4 + wave * 1.6;
  return {
    timestamp: Date.now(),
    platform: "linux",
    uptimeSec: 184_320 + tick * 2,
    cpu: {
      model: "AMD Ryzen 9 9950X · 16-Core",
      usagePercent: cpuUsage,
      cores: [
        Math.min(100, Math.max(4, Math.round(cpuUsage + 12))),
        Math.min(100, Math.max(4, Math.round(cpuUsage - 8))),
        Math.min(100, Math.max(4, Math.round(cpuUsage + 5))),
        Math.min(100, Math.max(4, Math.round(cpuUsage - 14))),
        Math.min(100, Math.max(4, Math.round(cpuUsage + 19))),
        Math.min(100, Math.max(4, Math.round(cpuUsage - 4))),
        Math.min(100, Math.max(4, Math.round(cpuUsage + 2))),
        Math.min(100, Math.max(4, Math.round(cpuUsage - 11))),
      ],
      loadAvg: [2.42, 1.98, 1.64],
      temperatureC: Math.round(56 + wave * 4),
    },
    memory: {
      totalBytes: 64 * GIB,
      usedBytes: Math.round(ramUsedGib * GIB),
      cachedBytes: Math.round(11.2 * GIB),
      freeBytes: Math.round((64 - ramUsedGib - 11.2) * GIB),
      swapTotalBytes: 8 * GIB,
      swapUsedBytes: Math.round(0.4 * GIB),
    },
    gpus: [
      {
        index: 0,
        name: "NVIDIA RTX 4090",
        vendor: "nvidia",
        utilizationPercent: gpuUtil,
        vramUsedBytes: Math.round((14.6 + Math.cos(tick * 0.5) * 1.1) * GIB),
        vramTotalBytes: 24 * GIB,
        temperatureC: Math.round(64 + Math.cos(tick * 0.6) * 5),
        powerWatts: Math.round(248 + Math.cos(tick * 0.6) * 42),
        powerLimitWatts: 450,
        fanPercent: Math.round(48 + Math.cos(tick * 0.6) * 8),
      },
    ],
    disks: [
      {
        mount: "/",
        device: "/dev/nvme0n1p2",
        fsType: "ext4",
        totalBytes: 1000 * GIB,
        usedBytes: 412 * GIB,
        availableBytes: 588 * GIB,
        readBytesPerSec: Math.round((142 + Math.abs(wave) * 90) * MIB),
        writeBytesPerSec: Math.round((58 + Math.abs(wave) * 45) * MIB),
        iops: Math.round(3200 + Math.abs(wave) * 1400),
      },
      {
        mount: "/models",
        device: "/dev/nvme1n1p1",
        fsType: "ext4",
        totalBytes: 2000 * GIB,
        usedBytes: 1380 * GIB,
        availableBytes: 620 * GIB,
        readBytesPerSec: Math.round((285 + Math.abs(wave) * 110) * MIB),
        writeBytesPerSec: Math.round(14 * MIB),
        iops: 5120,
      },
    ],
  };
}

export const demoSystemHistory: SystemSnapshot[] = Array.from({ length: 12 }, (_, i) =>
  makeDemoSystemSnapshot(i),
);
export const demoSystemSnapshot: SystemSnapshot = demoSystemHistory[demoSystemHistory.length - 1]!;

export const DEMO_IMG_INDIGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAABw0lEQVR4nAXBEROAMBQA4P5LGAaDaBc+7EbBINoNH+5GwaBkJd29u6hJFEVRFI2iKOp39H1JyvqMDTmbCjaXbAG2Vmyr2d6wQ7MT2WVYbNndsWdkL7EvSXmf8SHnU8Hnki/A14pvNd8bfmh+Ir8Mjy2/O/6M/CX+JSn0GQw5TAXMJSwAawVbDXsDh4YT4TIQW7g7eEZ4Cb4kFX0mhlxMhZhLsYBYK7HVYm/EocWJ4jIituLuxDOKl8SXpLLP5JDLqZBzKReQayW3Wu6NPLQ8UV5GxlbenXxG+ZL8klT1mRpyNRVqLtUCaq3UVqu9UYdWJ6rLqNiqu1PPqF5SX5Jin+GQ41TgXOICuFa41bg3eGg8ES+DscW7w2fEl/BLUttndsjtVNi5tAvYtbJbbffGHtqeaC9jY2vvzj6jfcl+Ser6zA25mwo3l24Bt1Zuq93euEO7E91lXGzd3blndC+5L0l9n/kh91Ph59Iv4NfKb7XfG39of6K/jI+tvzv/jP4l/yUp9RkNOU0FzSUtQGtFW017Q4emE+kyFFu6O3pGeom+JA19FoY8TEWYy7BAWKuw1WFvwqHDieEyIbbh7sIzhpfC9wMDkCSQON9oGgAAAABJRU5ErkJggg==";
export const DEMO_IMG_TERRACOTTA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAABvklEQVR4nAXBERPGIBgA4P2wJEmS5JXudklBUNKFYRiGYbK7BoPBYPDBYDAYDAaDwX7H9zzdAGgENAGaAS2AVkA/QBugHdAB6AR0AboBPYBeQB+gbujx2OOpx3OPlx6vPf71eOvx3uOjx2ePrx7fPX56/Pb463E3KDIqMikyK7IosiryU2RTZFfkUORU5FLkVuRR5FXkU6QbDB0NnQydDV0MXQ39GboZuht6GHoaehl6G/oY+hr6GdoNno2eTZ7Nni2erZ79PNs82z07PDs9uzy7PXs8ez37POuGAGOAKcAcYAmwBvgF2ALsAY4AZ4ArwB3gCfAG+AJ0Q+Rj5FPkc+RL5Gvkv8i3yPfIj8jPyK/I78ifyN/Iv8i7IYkxiSmJOYkliTWJXxJbEnsSRxJnElcSdxJPEm8SXxLdkOWY5ZTlnOWS5ZrlL8styz3LI8szyyvLO8snyzfLL8tuKHoseip6Lnopei36V/RW9F70UfRZ9FX0XfRT9Fv0V3Q3VDtWO1U7V7tUu1b7q3ardq/2qPas9qr2rvap9q32q7Ybmhubm5qbm1uaW5v7Nbc1tzd3NHc2dzV3N/c09zb3NfcHLCw4cHuDrOAAAAAASUVORK5CYII=";
export const DEMO_IMG_JADE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAABvUlEQVR4nAXBoQ6FIBQAUD+HRqPRaDQajcYokG5iBmZgBmZgBmZgBvaCM5lMJpPJ5O+8czrUGzQYNBo0GTQbtBi0GvQzaDfoMOg06DLoNugx6DXoMx3uHR4cHh2eHJ4dXhxeHf45vDt8OHw6fDl8O/w4/Dr8uY70QAYgI5AJyAxkAbIC+QHZgRxATiAXkBvIA+QF8kFHe08HT0dPJ09nTxdPV09/nu6eHp6enl6e3p4+nr6efr5jfWBDYGNgU2BzYEtga2C/wPbAjsDOwK7A7sCewN7AvtDxPvIh8jHyKfI58iXyNfJf5HvkR+Rn5Ffkd+RP5G/kX+xEn8SQxJjElMScxJLEmsQviT2JI4kziSuJO4kniTeJL3Wyz3LIcsxyynLOcslyzfKX5Z7lkeWZ5ZXlneWT5ZvllzvVFzUUNRY1FTUXtRS1FvUrai/qKOos6irqLuop6i3qK53uqx6qHqueqp6rXqpeq/5VvVd9VH1WfVV9V/1U/Vb91c72zQ7Njs1Ozc7NLs2uzf6a3Zs9mj2bvZq9m32afZv9Wgf9BsMG4wbTBvMGywbrBr8N9g2ODc4Nrg3uDZ4N3g2+7Q9y9yHw8KA2EgAAAABJRU5ErkJggg==";

/** Synthesizes a short local PCM WAV blob URL (soft 440Hz chime) with zero network requests. */
export function createDemoAudioUrl(): string | null {
  if (typeof URL === "undefined" || typeof Blob === "undefined") return null;
  const sampleRate = 8000;
  const durationSec = 1.5;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const envelope = Math.min(1, t * 20) * Math.exp(-t * 2.5);
    const sample = Math.sin(2 * Math.PI * 440 * t) * 0.25 * envelope;
    view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
  }
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

export const demoImageItems: ImageViewerItem[] = [
  {
    url: DEMO_IMG_INDIGO,
    alt: "Indigo gradient study",
    title: "Key frame 01 · Indigo study",
    caption: "Generated with seed 42 · 16:9 composition",
    meta: { model: "flux-schnell", ratio: "4:3", seed: 42 },
  },
  {
    url: DEMO_IMG_TERRACOTTA,
    alt: "Terracotta editorial study",
    title: "Key frame 02 · Atelier warmth",
    caption: "Color-matched to Atelier palette tokens",
    meta: { model: "flux-schnell", ratio: "4:3", seed: 108 },
  },
  {
    url: DEMO_IMG_JADE,
    alt: "Jade forest tone study",
    title: "Key frame 03 · Osaka Jade",
    caption: "High-contrast shadow study",
    meta: { model: "flux-schnell", ratio: "4:3", seed: 256 },
  },
];

export const demoMediaItems: MediaCardItem[] = [
  {
    id: "asset-1",
    kind: "image",
    url: DEMO_IMG_INDIGO,
    title: "Key frame 01 · Indigo",
    caption: "Rendered locally as a data PNG",
    meta: { ratio: "4:3", format: "PNG" },
  },
  {
    id: "asset-2",
    kind: "image",
    url: DEMO_IMG_TERRACOTTA,
    title: "Key frame 02 · Terracotta",
    caption: "Warm editorial plate",
    meta: { ratio: "4:3", format: "PNG" },
  },
  {
    id: "asset-3",
    kind: "audio",
    url: "/demo-narration.wav",
    title: "Voice narration take",
    durationSec: 18,
    peaks: [0.22, 0.48, 0.76, 0.61, 0.89, 0.45, 0.34, 0.72, 0.94, 0.68, 0.52, 0.28, 0.64, 0.81, 0.55, 0.31],
    meta: ["WAV", "48 kHz"],
  },
  {
    id: "asset-4",
    kind: "image",
    url: DEMO_IMG_JADE,
    title: "Key frame 03 · Jade",
    caption: "Cool shadow variant",
    meta: { ratio: "4:3", format: "PNG" },
  },
];

export const demoSequenceSnapshot: SequenceSnapshot = {
  id: "seq-release-42",
  title: "Agent workflow · PR verification",
  subtitle: "2 groups · 4 steps",
  status: "ok",
  durationMs: 38_400,
  groups: [
    {
      id: "grp-plan",
      label: "Research & Plan",
      tone: "ok",
      collapsible: true,
      steps: [
        {
          id: "step-1",
          label: "Load prompt templates",
          detail: "Parsed 3 Markdown templates from prompts/",
          tone: "ok",
          durationMs: 420,
          metrics: [{ label: "files", value: "3" }],
        },
        {
          id: "step-2",
          label: "Run input guardrails",
          detail: "pii-redact and max-length passed",
          tone: "ok",
          durationMs: 180,
          metrics: [{ label: "verdict", value: "allow", tone: "ok" }],
        },
      ],
    },
    {
      id: "grp-exec",
      label: "Tool Execution & Synthesis",
      tone: "ok",
      collapsible: true,
      steps: [
        {
          id: "step-3",
          label: "Execute search_docs tool",
          detail: "Returned 5 ranked documentation chunks",
          tone: "ok",
          durationMs: 1_840,
          metrics: [{ label: "tokens", value: "1,420" }],
        },
        {
          id: "step-4",
          label: "Stream final reply",
          detail: "Routed via anthropic / claude-sonnet-4-5",
          tone: "ok",
          durationMs: 4_120,
          metrics: [{ label: "cost", value: "$0.004" }],
        },
      ],
    },
  ],
};
