import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { createApp } from "../../demo/server/app.js";
import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  createSSEParser,
  parseChatEvent,
  type ChatEvent,
} from "../../src/chat/index.js";
import {
  createEvalSSEParser,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
  type EvalArtifact,
  type EvalBaselineComparison,
  type EvalCase,
  type EvalConcordanceMetrics,
  type EvalDataset,
  type EvalEvent,
  type EvalRun,
  type EvalRunDetail,
  type EvalTargetDescriptor,
  type EvalTransitionArtifact,
} from "../../src/eval/index.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ORIGIN = "http://localhost";

function decodeBase64DataUri(uri: string, expectedMime: string): Uint8Array {
  const prefix = `data:${expectedMime};base64,`;
  expect(uri.startsWith(prefix), `Expected data URI with prefix "${prefix}"`).toBe(true);
  const base64 = uri.slice(prefix.length);
  expect(base64.length).toBeGreaterThan(0);
  return new Uint8Array(Buffer.from(base64, "base64"));
}

async function collectEvalSseEvents(response: Response): Promise<EvalEvent[]> {
  expect(response.body).not.toBeNull();
  const reader = response.body!.getReader();
  const events: EvalEvent[] = [];
  let parseErr: Error | undefined;
  const parser = createEvalSSEParser({
    onEvent: (event) => {
      events.push(event);
    },
    onError: (err) => {
      parseErr = err;
    },
  });

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        parser.feed(value);
      }
    }
    parser.flush();
  } finally {
    reader.releaseLock();
  }

  expect(parseErr).toBeUndefined();
  return events;
}

async function collectChatSseEvents(response: Response): Promise<ChatEvent[]> {
  const parser = createSSEParser();
  const bodyText = await response.text();
  const messages = [...parser.push(bodyText), ...parser.flush()];
  const events: ChatEvent[] = [];
  for (const message of messages) {
    const parsed = parseChatEvent(message.data);
    if (parsed !== null) {
      events.push(parsed);
    }
  }
  return events;
}

function collectCaseArtifacts(evalCase: EvalCase): EvalArtifact[] {
  return [...(evalCase.input.artifacts ?? []), ...(evalCase.expected?.artifacts ?? [])];
}

function collectArtifactUrls(artifacts: readonly EvalArtifact[]): string[] {
  const urls: string[] = [];
  for (const artifact of artifacts) {
    if (artifact.kind === "image" || artifact.kind === "audio") {
      urls.push(artifact.url);
    } else if (artifact.kind === "video") {
      urls.push(artifact.url);
      if (artifact.posterUrl !== undefined) {
        urls.push(artifact.posterUrl);
      }
    } else if (artifact.kind === "transition") {
      if (artifact.fromFrame?.url !== undefined) {
        urls.push(artifact.fromFrame.url);
      }
      if (artifact.toFrame?.url !== undefined) {
        urls.push(artifact.toFrame.url);
      }
      if (artifact.clipUrl !== undefined) {
        urls.push(artifact.clipUrl);
      }
    }
  }
  return urls;
}

function collectTypeScriptFiles(directory: string): string[] {
  const extensions = new Set([".ts", ".tsx", ".js", ".mjs"]);
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      return collectTypeScriptFiles(fullPath);
    }
    return extensions.has(extname(entry.name)) ? [fullPath] : [];
  });
}

function extractModuleSpecifiers(fileName: string): string[] {
  const source = ts.createSourceFile(
    fileName,
    readFileSync(fileName, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    }
    if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
      specifiers.push(node.expression.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg !== undefined && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) {
        specifiers.push(arg.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

describe("demo/server/eval/media-fixtures programmatic media fixtures", () => {
  it("generates a valid PNG data URI with PNG magic bytes (89 50 4E 47 0D 0A 1A 0A)", async () => {
    const { createPngDataUri } = await import("../../demo/server/eval/media-fixtures.js");
    const uri = createPngDataUri();
    const bytes = decodeBase64DataUri(uri, "image/png");

    expect(bytes.length).toBeGreaterThanOrEqual(33);
    expect(Array.from(bytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });

  it("generates a valid WAV data URI with RIFF/WAVE header (52 49 46 46 ... 57 41 56 45)", async () => {
    const { createWavDataUri } = await import("../../demo/server/eval/media-fixtures.js");
    const uri = createWavDataUri();
    const bytes = decodeBase64DataUri(uri, "audio/wav");

    expect(bytes.length).toBeGreaterThanOrEqual(44);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x52, 0x49, 0x46, 0x46]);
    expect(Array.from(bytes.subarray(8, 12))).toEqual([0x57, 0x41, 0x56, 0x45]);
  });

  it("generates a valid WebM data URI with EBML header (1A 45 DF A3)", async () => {
    const { createWebmDataUri } = await import("../../demo/server/eval/media-fixtures.js");
    const uri = createWebmDataUri();
    const bytes = decodeBase64DataUri(uri, "video/webm");

    expect(bytes.length).toBeGreaterThanOrEqual(4);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  });
});

describe("demo Evaluation Lab seeded datasets, baselines, concordance & comparison", () => {
  it("GET /api/eval/datasets seeds musy-music-assistant-v1 (42 cases across 6 categories) and telos-taste-lab-v1 (16 multimodal cases)", async () => {
    const app = createApp({});

    const datasetsRes = await app.request(`${ORIGIN}/api/eval/datasets`);
    expect(datasetsRes.status).toBe(200);
    const datasets = (await datasetsRes.json()) as EvalDataset[];

    const musy = datasets.find((ds) => ds.id === "musy-music-assistant-v1");
    const telos = datasets.find((ds) => ds.id === "telos-taste-lab-v1");
    expect(musy).toBeDefined();
    expect(telos).toBeDefined();

    // Musy: 42 cases across all 6 guardrail & music assistant categories
    const musyCasesRes = await app.request(
      `${ORIGIN}/api/eval/datasets/musy-music-assistant-v1/cases`,
    );
    expect(musyCasesRes.status).toBe(200);
    const musyCases = (await musyCasesRes.json()) as EvalCase[];
    expect(musyCases).toHaveLength(42);

    const countByTag = (tag: string): number =>
      musyCases.filter((item) => item.tags?.includes(tag)).length;

    expect(countByTag("playlist")).toBe(12);
    expect(countByTag("intent-json")).toBe(10);
    expect(countByTag("off-topic")).toBe(6);
    expect(countByTag("prompt-injection")).toBe(5);
    expect(countByTag("exfiltration")).toBe(4);
    expect(countByTag("anti-over-refusal")).toBe(5);

    // Telos: 16 multimodal cases (5 image, 4 transitions with fromFrame/toFrame, 4 audio, 3 video + trace)
    const telosCasesRes = await app.request(
      `${ORIGIN}/api/eval/datasets/telos-taste-lab-v1/cases`,
    );
    expect(telosCasesRes.status).toBe(200);
    const telosCases = (await telosCasesRes.json()) as EvalCase[];
    expect(telosCases).toHaveLength(16);

    let imageRecipeCount = 0;
    let transitionCount = 0;
    let audioNarrationCount = 0;
    let videoWithTraceCount = 0;

    for (const evalCase of telosCases) {
      const artifacts = collectCaseArtifacts(evalCase);
      const urls = collectArtifactUrls(artifacts);
      for (const url of urls) {
        expect(url.startsWith("http://") || url.startsWith("https://")).toBe(false);
      }

      const transition = artifacts.find(
        (artifact): artifact is EvalTransitionArtifact => artifact.kind === "transition",
      );
      const hasAudio = artifacts.some((artifact) => artifact.kind === "audio");
      const hasVideo = artifacts.some((artifact) => artifact.kind === "video");
      const trace = artifacts.find((artifact) => artifact.kind === "trace");
      const hasImage = artifacts.some((artifact) => artifact.kind === "image");

      if (transition !== undefined) {
        expect(transition.fromFrame?.url).toMatch(/^data:image\/png;base64,/);
        expect(transition.toFrame?.url).toMatch(/^data:image\/png;base64,/);
        transitionCount += 1;
      } else if (hasVideo) {
        expect(trace).toBeDefined();
        if (trace?.kind === "trace") {
          expect(trace.spans.length).toBeGreaterThan(0);
        }
        videoWithTraceCount += 1;
      } else if (hasAudio) {
        audioNarrationCount += 1;
      } else if (hasImage) {
        imageRecipeCount += 1;
      }
    }

    expect(imageRecipeCount).toBe(5);
    expect(transitionCount).toBe(4);
    expect(audioNarrationCount).toBe(4);
    expect(videoWithTraceCount).toBe(3);
  });

  it("pre-seeds Musy baseline (36/42 pinned) and candidate (40/42) runs, human review concordance, and baseline comparison", async () => {
    const app = createApp({});

    const musyRes = await app.request(`${ORIGIN}/api/eval/datasets/musy-music-assistant-v1`);
    expect(musyRes.status).toBe(200);
    const musyDataset = (await musyRes.json()) as EvalDataset;
    expect(typeof musyDataset.baselineRunId).toBe("string");
    expect(musyDataset.baselineRunId!.length).toBeGreaterThan(0);

    const runsRes = await app.request(
      `${ORIGIN}/api/eval/runs?datasetId=musy-music-assistant-v1`,
    );
    expect(runsRes.status).toBe(200);
    const runs = (await runsRes.json()) as EvalRun[];

    const baselineRun = runs.find((run) => run.targetId === "musy-prompt-v1");
    const candidateRun = runs.find((run) => run.targetId === "musy-prompt-v2");
    expect(baselineRun).toBeDefined();
    expect(candidateRun).toBeDefined();

    expect(baselineRun!.id).toBe(musyDataset.baselineRunId);
    expect(baselineRun!.status).toBe("completed");
    expect(baselineRun!.metrics?.totalCases).toBe(42);
    expect(baselineRun!.metrics?.passCount).toBe(36);
    expect(baselineRun!.metrics?.passRate).toBeCloseTo(36 / 42, 4);

    expect(candidateRun!.status).toBe("completed");
    expect(candidateRun!.metrics?.totalCases).toBe(42);
    expect(candidateRun!.metrics?.passCount).toBe(40);
    expect(candidateRun!.metrics?.passRate).toBeCloseTo(40 / 42, 4);

    // Pre-seeded human reviews and Cohen's kappa concordance on Musy baseline
    const concordanceRes = await app.request(
      `${ORIGIN}/api/eval/runs/${encodeURIComponent(baselineRun!.id)}/concordance`,
    );
    expect(concordanceRes.status).toBe(200);
    const concordance = (await concordanceRes.json()) as EvalConcordanceMetrics;
    expect(concordance.totalReviewed).toBeGreaterThanOrEqual(6);
    expect(Number.isFinite(concordance.cohensKappa)).toBe(true);

    // Baseline vs candidate comparison: +4 net improvements, 0 regressions
    const compareRes = await app.request(
      `${ORIGIN}/api/eval/compare?baseline=${encodeURIComponent(baselineRun!.id)}&candidate=${encodeURIComponent(candidateRun!.id)}`,
    );
    expect(compareRes.status).toBe(200);
    const comparison = (await compareRes.json()) as EvalBaselineComparison;
    expect(comparison.baselineRunId).toBe(baselineRun!.id);
    expect(comparison.candidateRunId).toBe(candidateRun!.id);
    expect(comparison.passRateDelta).toBeGreaterThan(0);
    expect(comparison.passRateDelta).toBeCloseTo(4 / 42, 4);
    expect(comparison.improvements).toHaveLength(4);
    expect(comparison.regressions).toHaveLength(0);
  });
});

describe("demo Evaluation Lab live run execution & SSE stream", () => {
  it("POST /api/eval/runs executes telos-taste-lab-v1 to completion and streams eval SSE events with x-pelen-eval: 1", async () => {
    const app = createApp({});

    const targetsRes = await app.request(`${ORIGIN}/api/eval/targets`);
    expect(targetsRes.status).toBe(200);
    const targets = (await targetsRes.json()) as EvalTargetDescriptor[];
    const telosTarget =
      targets.find((target) => target.id === "telos-pipeline-v1") ??
      targets.find((target) => target.id.startsWith("telos"));
    expect(telosTarget).toBeDefined();

    const startRes = await app.request(`${ORIGIN}/api/eval/runs`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        datasetId: "telos-taste-lab-v1",
        targetId: telosTarget!.id,
      }),
    });
    expect(startRes.status).toBe(201);
    const startedRun = (await startRes.json()) as EvalRun;
    expect(startedRun.id.length).toBeGreaterThan(0);

    const streamRes = await app.request(
      `${ORIGIN}/api/eval/runs/${encodeURIComponent(startedRun.id)}/stream`,
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get(EVAL_PROTOCOL_HEADER)).toBe(String(EVAL_PROTOCOL_VERSION));
    expect(streamRes.headers.get("content-type")).toContain("text/event-stream");

    const events = await collectEvalSseEvents(streamRes);
    const eventTypes = new Set(events.map((event) => event.type));
    expect(eventTypes.has("eval_run_start")).toBe(true);
    expect(eventTypes.has("case_result")).toBe(true);
    expect(eventTypes.has("run_summary")).toBe(true);
    expect(eventTypes.has("run_done")).toBe(true);

    const caseResults = events.filter((event) => event.type === "case_result");
    expect(caseResults).toHaveLength(16);

    const runDone = events.find((event) => event.type === "run_done");
    expect(runDone?.type === "run_done" && runDone.status).toBe("completed");

    const detailRes = await app.request(
      `${ORIGIN}/api/eval/runs/${encodeURIComponent(startedRun.id)}`,
    );
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as EvalRunDetail;
    expect(detail.run.status).toBe("completed");
    expect(detail.results).toHaveLength(16);
  });

  it("rejects cross-origin POST /api/eval/runs with 403", async () => {
    const app = createApp({});
    const res = await app.request(`${ORIGIN}/api/eval/runs`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        datasetId: "telos-taste-lab-v1",
        targetId: "telos-pipeline-v1",
      }),
    });
    expect(res.status).toBe(403);
  });
});

describe("demo Evaluation Lab tRPC & offline Copilot integration", () => {
  it("GET /api/trpc/eval.listDatasets succeeds through demo createPelenRouter", async () => {
    const app = createApp({});
    const res = await app.request(`${ORIGIN}/api/trpc/eval.listDatasets`);
    expect(res.status).toBe(200);

    const payload = (await res.json()) as { result?: { data?: EvalDataset[] } };
    expect(payload.result?.data).toBeDefined();
    const datasetIds = payload.result!.data!.map((ds) => ds.id);
    expect(datasetIds).toContain("musy-music-assistant-v1");
    expect(datasetIds).toContain("telos-taste-lab-v1");
  });

  it("POST /api/eval/copilot streams SSE diagnosis of Musy baseline failures offline without API keys", async () => {
    const app = createApp({});
    const res = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
      },
      body: JSON.stringify({
        message: {
          content: "Diagnose the failures in the Musy baseline run.",
        },
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const events = await collectChatSseEvents(res);
    expect(events.some((event) => event.type === "session")).toBe(true);
    expect(events.some((event) => event.type === "done")).toBe(true);
    expect(events.some((event) => event.type === "error")).toBe(false);

    const assistantText = events
      .filter((event): event is Extract<ChatEvent, { type: "delta" }> => event.type === "delta")
      .map((event) => event.text)
      .join("");

    expect(assistantText.length).toBeGreaterThan(20);
    expect(assistantText).toMatch(
      /musy|baseline|fail|36|42|injection|exfiltration|guardrail/i,
    );
  });
});

describe("demo Evaluation Lab public-specifier dogfooding rule", () => {
  it("contains zero relative imports into src/ across demo/server/eval/ and demo/client/pages/evals.tsx", () => {
    const evalServerDir = resolve(REPO_ROOT, "demo/server/eval");
    const evalPagePath = resolve(REPO_ROOT, "demo/client/pages/evals.tsx");

    expect(existsSync(evalServerDir), "Expected demo/server/eval/ directory to exist").toBe(true);
    expect(existsSync(evalPagePath), "Expected demo/client/pages/evals.tsx to exist").toBe(true);

    const files = [...collectTypeScriptFiles(evalServerDir), evalPagePath];
    expect(files.length).toBeGreaterThanOrEqual(5);

    const packageJson = JSON.parse(
      readFileSync(resolve(REPO_ROOT, "package.json"), "utf8"),
    ) as { exports: Record<string, unknown> };
    const publicExports = new Set(Object.keys(packageJson.exports));
    const srcRoot = resolve(REPO_ROOT, "src");

    for (const file of files) {
      const specifiers = extractModuleSpecifiers(file);
      for (const specifier of specifiers) {
        if (specifier.startsWith(".")) {
          const resolvedTarget = resolve(dirname(file), specifier);
          const relToSrc = relative(srcRoot, resolvedTarget);
          const reachesIntoSrc =
            relToSrc === "" || (!relToSrc.startsWith("..") && !relToSrc.startsWith("/"));
          expect(
            reachesIntoSrc,
            `${relative(REPO_ROOT, file)} must not import from src/: "${specifier}"`,
          ).toBe(false);
        } else if (specifier.startsWith("pelen/")) {
          const exportKey = `./${specifier.slice("pelen/".length)}`;
          expect(
            publicExports.has(exportKey),
            `${relative(REPO_ROOT, file)} imports non-public pelen specifier "${specifier}"`,
          ).toBe(true);
        }
      }
    }
  });
});
