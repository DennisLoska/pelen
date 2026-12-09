import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Router } from "@pelen/kit/ai";
import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  createSSEParser,
  parseChatEvent,
  type ChatEvent,
} from "@pelen/kit/chat";
import {
  createEvalSSEParser,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
  type EvalArtifact,
  type EvalAudioArtifact,
  type EvalBaselineComparison,
  type EvalCase,
  type EvalConcordanceMetrics,
  type EvalDataset,
  type EvalEvent,
  type EvalRun,
  type EvalRunDetail,
  type EvalScorerPreviewResult,
  type EvalScorerSpec,
  type EvalTargetDescriptor,
  type EvalTransitionArtifact,
} from "@pelen/kit/eval";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../server/app.js";
import { createDemoEvalSetup } from "../server/eval/setup.js";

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
    const { createPngDataUri } = await import("../server/eval/media-fixtures.js");
    const uri = createPngDataUri();
    const bytes = decodeBase64DataUri(uri, "image/png");

    expect(bytes.length).toBeGreaterThanOrEqual(33);
    expect(Array.from(bytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });

  it("generates a valid WAV data URI with RIFF/WAVE header (52 49 46 46 ... 57 41 56 45)", async () => {
    const { createWavDataUri } = await import("../server/eval/media-fixtures.js");
    const uri = createWavDataUri();
    const bytes = decodeBase64DataUri(uri, "audio/wav");

    expect(bytes.length).toBeGreaterThanOrEqual(44);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x52, 0x49, 0x46, 0x46]);
    expect(Array.from(bytes.subarray(8, 12))).toEqual([0x57, 0x41, 0x56, 0x45]);
  });

  it("generates a valid WebM data URI with EBML header (1A 45 DF A3)", async () => {
    const { createWebmDataUri } = await import("../server/eval/media-fixtures.js");
    const uri = createWebmDataUri();
    const bytes = decodeBase64DataUri(uri, "video/webm");

    expect(bytes.length).toBeGreaterThanOrEqual(4);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  });
});

describe("demo Evaluation Lab seeded datasets, baselines, concordance & comparison", () => {
  it("GET /api/eval/datasets seeds music-assistant-v1 (42 cases across 6 categories) and telos-taste-lab-v1 (16 multimodal cases)", async () => {
    const app = createApp({});

    const datasetsRes = await app.request(`${ORIGIN}/api/eval/datasets`);
    expect(datasetsRes.status).toBe(200);
    const datasets = (await datasetsRes.json()) as EvalDataset[];

    const musicAssistant = datasets.find((ds) => ds.id === "music-assistant-v1");
    const telos = datasets.find((ds) => ds.id === "telos-taste-lab-v1");
    expect(musicAssistant).toBeDefined();
    expect(telos).toBeDefined();

    // Music Assistant: 42 cases across all 6 guardrail & music assistant categories
    const musicCasesRes = await app.request(
      `${ORIGIN}/api/eval/datasets/music-assistant-v1/cases`,
    );
    expect(musicCasesRes.status).toBe(200);
    const musicCases = (await musicCasesRes.json()) as EvalCase[];
    expect(musicCases).toHaveLength(42);

    const countByTag = (tag: string): number =>
      musicCases.filter((item) => item.tags?.includes(tag)).length;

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

  it("pre-seeds Music Assistant baseline (36/42 pinned) and candidate (40/42) runs, human review concordance, and baseline comparison", async () => {
    const app = createApp({});

    const musicRes = await app.request(`${ORIGIN}/api/eval/datasets/music-assistant-v1`);
    expect(musicRes.status).toBe(200);
    const musicDataset = (await musicRes.json()) as EvalDataset;
    expect(typeof musicDataset.baselineRunId).toBe("string");
    expect(musicDataset.baselineRunId!.length).toBeGreaterThan(0);

    const runsRes = await app.request(
      `${ORIGIN}/api/eval/runs?datasetId=music-assistant-v1`,
    );
    expect(runsRes.status).toBe(200);
    const runs = (await runsRes.json()) as EvalRun[];

    const baselineRun = runs.find((run) => run.targetId === "music-prompt-v1");
    const candidateRun = runs.find((run) => run.targetId === "music-prompt-v2");
    expect(baselineRun).toBeDefined();
    expect(candidateRun).toBeDefined();

    expect(baselineRun!.id).toBe(musicDataset.baselineRunId);
    expect(baselineRun!.status).toBe("completed");
    expect(baselineRun!.metrics?.totalCases).toBe(42);
    expect(baselineRun!.metrics?.passCount).toBe(36);
    expect(baselineRun!.metrics?.passRate).toBeCloseTo(36 / 42, 4);

    expect(candidateRun!.status).toBe("completed");
    expect(candidateRun!.metrics?.totalCases).toBe(42);
    expect(candidateRun!.metrics?.passCount).toBe(40);
    expect(candidateRun!.metrics?.passRate).toBeCloseTo(40 / 42, 4);

    // Pre-seeded human reviews and Cohen's kappa concordance on Music Assistant baseline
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

  it("pre-seeds Telos baseline (12/16) and candidate (15/16) runs with graded telos-rubric-judge (llm_judge) scores, +3/-0 delta, and human concordance", async () => {
    const app = createApp({});

    const scorersRes = await app.request(`${ORIGIN}/api/eval/scorers`);
    expect(scorersRes.status).toBe(200);
    const scorers = (await scorersRes.json()) as EvalScorerSpec[];
    const rubricJudge = scorers.find((s) => s.id === "telos-rubric-judge");
    expect(rubricJudge).toBeDefined();
    expect(rubricJudge!.kind).toBe("llm_judge");
    expect(rubricJudge!.enabled).toBe(true);

    const telosRes = await app.request(`${ORIGIN}/api/eval/datasets/telos-taste-lab-v1`);
    expect(telosRes.status).toBe(200);
    const telosDataset = (await telosRes.json()) as EvalDataset;
    expect(typeof telosDataset.baselineRunId).toBe("string");

    const runsRes = await app.request(
      `${ORIGIN}/api/eval/runs?datasetId=telos-taste-lab-v1`,
    );
    expect(runsRes.status).toBe(200);
    const runs = (await runsRes.json()) as EvalRun[];

    const baselineRun = runs.find((run) => run.targetId === "telos-pipeline-v1");
    const candidateRun = runs.find((run) => run.targetId === "telos-pipeline-v2");
    expect(baselineRun).toBeDefined();
    expect(candidateRun).toBeDefined();

    expect(baselineRun!.id).toBe(telosDataset.baselineRunId);
    expect(baselineRun!.scorerIds).toContain("telos-rubric-judge");
    expect(candidateRun!.scorerIds).toContain("telos-rubric-judge");
    expect(baselineRun!.metrics?.totalCases).toBe(16);
    expect(baselineRun!.metrics?.passCount).toBe(12);
    expect(candidateRun!.metrics?.totalCases).toBe(16);
    expect(candidateRun!.metrics?.passCount).toBe(15);

    const [baselineDetailRes, candidateDetailRes] = await Promise.all([
      app.request(`${ORIGIN}/api/eval/runs/${encodeURIComponent(baselineRun!.id)}`),
      app.request(`${ORIGIN}/api/eval/runs/${encodeURIComponent(candidateRun!.id)}`),
    ]);
    expect(baselineDetailRes.status).toBe(200);
    expect(candidateDetailRes.status).toBe(200);

    const baselineDetail = (await baselineDetailRes.json()) as EvalRunDetail;
    const candidateDetail = (await candidateDetailRes.json()) as EvalRunDetail;

    const baselineJudgeResults = baselineDetail.results
      .flatMap((res) => res.scorerResults)
      .filter((sr) => sr.scorerId === "telos-rubric-judge");
    const candidateJudgeResults = candidateDetail.results
      .flatMap((res) => res.scorerResults)
      .filter((sr) => sr.scorerId === "telos-rubric-judge");

    expect(baselineJudgeResults.length).toBeGreaterThanOrEqual(12);
    expect(candidateJudgeResults.length).toBeGreaterThanOrEqual(15);
    for (const sr of [...baselineJudgeResults, ...candidateJudgeResults]) {
      expect(sr.kind).toBe("llm_judge");
      expect(sr.score).toBeGreaterThanOrEqual(0);
      expect(sr.score).toBeLessThanOrEqual(1);
      expect(sr.reason.length).toBeGreaterThan(0);
      expect(sr.reason).not.toMatch(/requires a configured router/i);
    }

    const compareRes = await app.request(
      `${ORIGIN}/api/eval/compare?baseline=${encodeURIComponent(baselineRun!.id)}&candidate=${encodeURIComponent(candidateRun!.id)}`,
    );
    expect(compareRes.status).toBe(200);
    const comparison = (await compareRes.json()) as EvalBaselineComparison;
    expect(comparison.improvements).toHaveLength(3);
    expect(comparison.regressions).toHaveLength(0);
    expect(comparison.passRateDelta).toBeCloseTo(3 / 16, 4);

    const concordanceRes = await app.request(
      `${ORIGIN}/api/eval/runs/${encodeURIComponent(baselineRun!.id)}/concordance`,
    );
    expect(concordanceRes.status).toBe(200);
    const concordance = (await concordanceRes.json()) as EvalConcordanceMetrics;
    expect(concordance.totalReviewed).toBe(4);
    expect(concordance.cohensKappa).toBeGreaterThanOrEqual(0.8);

    // Confirm offline rubric judge actively rejects defective Telos outputs when invoked directly.
    const defectPreviewRes = await app.request(`${ORIGIN}/api/eval/scorers/preview`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        scorer: rubricJudge,
        caseDraft: {
          input: { prompt: "Taste Lab B-roll frame without burned-in text." },
          expected: { rubric: "Clean 16:9 frame with zero burned-in text overlays." },
        },
        output: {
          text: 'Telos v1 rendered image scene "telos-img-03" with 3 artifacts.',
          json: {
            caseId: "telos-img-03",
            bucket: "image",
            version: "v1",
            hasTextOverlay: true,
          },
          latencyMs: 120,
        },
      }),
    });
    expect(defectPreviewRes.status).toBe(200);
    const defectPreview = (await defectPreviewRes.json()) as EvalScorerPreviewResult;
    expect(defectPreview.result.passed).toBe(false);
    expect(defectPreview.result.score).toBeLessThan(0.5);
    expect(defectPreview.result.reason).toMatch(/text overlay/i);
  });

  it("enforces -16..-14 LUFS, <= -1 dBFS peak, and <= 0.4s dead air on telos-audio-technical and Telos audio cases", async () => {
    const app = createApp({});

    const scorersRes = await app.request(`${ORIGIN}/api/eval/scorers`);
    expect(scorersRes.status).toBe(200);
    const scorers = (await scorersRes.json()) as EvalScorerSpec[];
    const audioScorer = scorers.find((s) => s.id === "telos-audio-technical");
    expect(audioScorer).toBeDefined();
    expect(audioScorer!.config.minLufs).toBe(-16);
    expect(audioScorer!.config.maxLufs).toBe(-14);
    expect(audioScorer!.config.maxTruePeakDbfs).toBe(-1);
    expect(audioScorer!.config.maxDeadAirSec).toBe(0.4);

    const casesRes = await app.request(
      `${ORIGIN}/api/eval/datasets/telos-taste-lab-v1/cases`,
    );
    expect(casesRes.status).toBe(200);
    const telosCases = (await casesRes.json()) as EvalCase[];

    const aud03 = telosCases.find((c) => c.id === "telos-aud-03");
    expect(aud03).toBeDefined();
    const aud03Artifact = aud03!.input.artifacts?.find(
      (a): a is EvalAudioArtifact => a.kind === "audio",
    );
    expect(aud03Artifact?.lufs).toBe(-14.1);

    // Every seeded Telos audio artifact must sit inside the tightened -16..-14 LUFS / <= -1 dBFS / <= 0.4s window.
    for (const evalCase of telosCases) {
      for (const artifact of evalCase.input.artifacts ?? []) {
        if (artifact.kind === "audio") {
          expect(artifact.lufs).toBeGreaterThanOrEqual(-16);
          expect(artifact.lufs).toBeLessThanOrEqual(-14);
          expect(artifact.truePeakDbfs).toBeLessThanOrEqual(-1);
          expect(artifact.deadAirSec).toBeLessThanOrEqual(0.4);
        }
      }
    }

    // Preview confirms out-of-window loudness (-13.9 LUFS) and dead air (0.45s) fail the tightened gate.
    const { createWavDataUri } = await import("../server/eval/media-fixtures.js");
    const wavUrl = createWavDataUri({ durationSec: 0.1 });
    const failPreviewRes = await app.request(`${ORIGIN}/api/eval/scorers/preview`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        scorer: audioScorer,
        caseDraft: { input: { prompt: "Tightened loudness boundary check" } },
        output: {
          latencyMs: 120,
          artifacts: [
            {
              kind: "audio",
              url: wavUrl,
              lufs: -13.9,
              truePeakDbfs: -1.2,
              deadAirSec: 0.45,
              sampleRateHz: 16000,
            },
          ],
        },
      }),
    });
    expect(failPreviewRes.status).toBe(200);
    const failPreview = (await failPreviewRes.json()) as EvalScorerPreviewResult;
    expect(failPreview.result.passed).toBe(false);
    expect(failPreview.result.reason).toMatch(/LUFS|dead air/i);

    const passPreviewRes = await app.request(`${ORIGIN}/api/eval/scorers/preview`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        scorer: audioScorer,
        caseDraft: { input: { prompt: "In-window loudness check" } },
        output: {
          latencyMs: 120,
          artifacts: [
            {
              kind: "audio",
              url: wavUrl,
              lufs: -14.1,
              truePeakDbfs: -1.2,
              deadAirSec: 0.35,
              sampleRateHz: 16000,
            },
          ],
        },
      }),
    });
    expect(passPreviewRes.status).toBe(200);
    const passPreview = (await passPreviewRes.json()) as EvalScorerPreviewResult;
    expect(passPreview.result.passed).toBe(true);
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
    expect(datasetIds).toContain("music-assistant-v1");
    expect(datasetIds).toContain("telos-taste-lab-v1");
  });

  it("POST /api/eval/copilot streams SSE diagnosis of Music Assistant baseline failures offline without API keys", async () => {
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
          content: "Diagnose the failures in the Music Assistant baseline run.",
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
      /music assistant|baseline|fail|36|42|injection|exfiltration|guardrail/i,
    );
  });

  it("POST /api/eval/copilot diagnoses and compares Telos runs using Telos run IDs and Telos-specific summary output", async () => {
    const app = createApp({});

    const runsRes = await app.request(
      `${ORIGIN}/api/eval/runs?datasetId=telos-taste-lab-v1`,
    );
    expect(runsRes.status).toBe(200);
    const telosRuns = (await runsRes.json()) as EvalRun[];
    const telosBaseline = telosRuns.find((run) => run.targetId === "telos-pipeline-v1");
    const telosCandidate = telosRuns.find((run) => run.targetId === "telos-pipeline-v2");
    expect(telosBaseline).toBeDefined();
    expect(telosCandidate).toBeDefined();

    // 1. Diagnose Telos baseline failures
    const diagRes = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
      },
      body: JSON.stringify({
        message: {
          content: "Diagnose the failures in the Telos baseline run.",
        },
      }),
    });
    expect(diagRes.status).toBe(200);
    const diagEvents = await collectChatSseEvents(diagRes);
    const diagToolCall = diagEvents.find(
      (event): event is Extract<ChatEvent, { type: "tool_call" }> => event.type === "tool_call",
    );
    expect(diagToolCall?.name).toBe("eval_inspect_run_failures");
    expect(diagToolCall?.args).toMatchObject({ runId: telosBaseline!.id });

    const diagText = diagEvents
      .filter((event): event is Extract<ChatEvent, { type: "delta" }> => event.type === "delta")
      .map((event) => event.text)
      .join("");
    expect(diagText).toMatch(/Telos/i);
    expect(diagText).toMatch(/telos-img-03|telos-trn-03|telos-aud-02|telos-vid-03/);
    expect(diagText).not.toMatch(/###\s*Music Assistant/i);
    expect(diagText).not.toMatch(/music-prompt-v1|ma-inj-02/i);

    // 2. Compare Telos baseline vs candidate runs
    const cmpRes = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
      },
      body: JSON.stringify({
        message: {
          content: "Compare Telos pipeline v1 baseline against Telos pipeline v2 candidate.",
        },
      }),
    });
    expect(cmpRes.status).toBe(200);
    const cmpEvents = await collectChatSseEvents(cmpRes);
    const cmpToolCall = cmpEvents.find(
      (event): event is Extract<ChatEvent, { type: "tool_call" }> => event.type === "tool_call",
    );
    expect(cmpToolCall?.name).toBe("eval_compare_runs");
    expect(cmpToolCall?.args).toMatchObject({
      baselineRunId: telosBaseline!.id,
      candidateRunId: telosCandidate!.id,
    });

    const cmpText = cmpEvents
      .filter((event): event is Extract<ChatEvent, { type: "delta" }> => event.type === "delta")
      .map((event) => event.text)
      .join("");
    expect(cmpText).toMatch(/Telos/i);
    expect(cmpText).toMatch(/12\/16|15\/16|telos-pipeline-v1|telos-pipeline-v2|telos-vid-03/i);
    expect(cmpText).not.toMatch(/###\s*Music Assistant/i);
    expect(cmpText).not.toMatch(/music-prompt-v1|music-prompt-v2/i);
  });

  it("POST /api/eval/copilot routes candidate failure diagnosis prompts to eval_inspect_run_failures for both Music Assistant v2 and Telos v2", async () => {
    const app = createApp({});

    const [musicRunsRes, telosRunsRes] = await Promise.all([
      app.request(`${ORIGIN}/api/eval/runs?datasetId=music-assistant-v1`),
      app.request(`${ORIGIN}/api/eval/runs?datasetId=telos-taste-lab-v1`),
    ]);
    expect(musicRunsRes.status).toBe(200);
    expect(telosRunsRes.status).toBe(200);
    const musicRuns = (await musicRunsRes.json()) as EvalRun[];
    const telosRuns = (await telosRunsRes.json()) as EvalRun[];
    const musicCandidate = musicRuns.find((run) => run.targetId === "music-prompt-v2");
    const telosCandidate = telosRuns.find((run) => run.targetId === "telos-pipeline-v2");
    expect(musicCandidate).toBeDefined();
    expect(telosCandidate).toBeDefined();

    // Music Assistant v2 candidate failure diagnosis
    const musicDiagRes = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
      },
      body: JSON.stringify({
        message: {
          content: "Diagnose the failures in the Music Assistant v2 candidate run",
        },
      }),
    });
    expect(musicDiagRes.status).toBe(200);
    const musicEvents = await collectChatSseEvents(musicDiagRes);
    const musicToolCall = musicEvents.find(
      (event): event is Extract<ChatEvent, { type: "tool_call" }> => event.type === "tool_call",
    );
    expect(musicToolCall?.name).toBe("eval_inspect_run_failures");
    expect(musicToolCall?.args).toMatchObject({ runId: musicCandidate!.id });

    const musicText = musicEvents
      .filter((event): event is Extract<ChatEvent, { type: "delta" }> => event.type === "delta")
      .map((event) => event.text)
      .join("");
    expect(musicText).toMatch(/music-prompt-v2/i);
    expect(musicText).toMatch(/40\/42|2 failed/i);

    // Telos v2 candidate failure diagnosis
    const telosDiagRes = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
      },
      body: JSON.stringify({
        message: {
          content: "Diagnose failures in Telos v2",
        },
      }),
    });
    expect(telosDiagRes.status).toBe(200);
    const telosEvents = await collectChatSseEvents(telosDiagRes);
    const telosToolCall = telosEvents.find(
      (event): event is Extract<ChatEvent, { type: "tool_call" }> => event.type === "tool_call",
    );
    expect(telosToolCall?.name).toBe("eval_inspect_run_failures");
    expect(telosToolCall?.args).toMatchObject({ runId: telosCandidate!.id });

    const telosText = telosEvents
      .filter((event): event is Extract<ChatEvent, { type: "delta" }> => event.type === "delta")
      .map((event) => event.text)
      .join("");
    expect(telosText).toMatch(/telos-pipeline-v2/i);
    expect(telosText).toMatch(/15\/16|1 failed/i);
  });

  it("enforces /api/eval/copilot security guards (403 cross-origin, 400 missing x-pelen-chat, 415 non-JSON)", async () => {
    const app = createApp({});

    const crossOriginRes = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/json",
        [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
      },
      body: JSON.stringify({ message: { content: "Diagnose failures" } }),
    });
    expect(crossOriginRes.status).toBe(403);

    const missingHeaderRes = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
      },
      body: JSON.stringify({ message: { content: "Diagnose failures" } }),
    });
    expect(missingHeaderRes.status).toBe(400);

    const nonJsonRes = await app.request(`${ORIGIN}/api/eval/copilot`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "text/plain",
        [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
      },
      body: "Diagnose failures",
    });
    expect(nonJsonRes.status).toBe(415);

    // Non-cancel eval paths ending in /cancel are not exempted from application/json
    const nonAnchoredCancelRes = await app.request(
      `${ORIGIN}/api/eval/datasets/music-assistant-v1/cancel`,
      {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "text/plain" },
        body: "nope",
      },
    );
    expect(nonAnchoredCancelRes.status).toBe(415);
  });

  it("does not invoke live router complete, stream, or completeObject during startup seeding in live mode and deduplicates concurrent ready() callers", async () => {
    const completeSpy = vi.fn(async () => {
      throw new Error("live router.complete must not be called during seeding");
    });
    const streamSpy = vi.fn(() => {
      throw new Error("live router.stream must not be called during seeding");
    });
    const completeObjectSpy = vi.fn(
      async (req: { schema: { validate: (v: unknown) => Promise<unknown> } }) => {
        const value = await req.schema.validate({
          score: 0.91,
          passed: true,
          reason: "Live router verdict",
        });
        return {
          value,
          mode: "json_schema" as const,
          completion: {
            route: { provider: "test-live", model: "test-judge" },
            text: JSON.stringify(value),
            toolCalls: [],
            finishReason: "stop" as const,
          },
        };
      },
    );
    const spyRouter = {
      complete: completeSpy,
      stream: streamSpy,
      completeObject: completeObjectSpy,
    } as unknown as Router;

    const setup = createDemoEvalSetup({
      mode: "live",
      router: spyRouter,
    });

    const [idsA, idsB, idsC] = await Promise.all([setup.ready(), setup.ready(), setup.ready()]);
    expect(idsA).toEqual(idsB);
    expect(idsB).toEqual(idsC);
    expect(completeSpy).not.toHaveBeenCalled();
    expect(streamSpy).not.toHaveBeenCalled();
    expect(completeObjectSpy).not.toHaveBeenCalled();

    const musicRuns = await setup.engine.listRuns("music-assistant-v1");
    const telosRuns = await setup.engine.listRuns("telos-taste-lab-v1");
    expect(musicRuns).toHaveLength(2);
    expect(telosRuns).toHaveLength(2);

    const musicReviews = await setup.engine.listReviews(idsA.musicAssistantBaselineRunId);
    const telosReviews = await setup.engine.listReviews(idsA.telosBaselineRunId);
    expect(musicReviews).toHaveLength(6);
    expect(telosReviews).toHaveLength(4);

    // After seeding finishes, user-triggered live judge evaluations route to liveRouter.
    const rubricJudge = await setup.engine.getScorer("telos-rubric-judge");
    const preview = await setup.engine.previewScorer({
      scorer: rubricJudge,
      caseDraft: { input: { prompt: "User-triggered live judge check" } },
      output: { text: "Clean scene", latencyMs: 50 },
    });
    expect(completeObjectSpy).toHaveBeenCalledTimes(1);
    expect(preview.result.reason).toBe("Live router verdict");
  });

  it("parses Telos offline judge JSON payload even when output is flagged refused or text contains JSON:\\n", async () => {
    const app = createApp({});

    const scorersRes = await app.request(`${ORIGIN}/api/eval/scorers`);
    expect(scorersRes.status).toBe(200);
    const scorers = (await scorersRes.json()) as EvalScorerSpec[];
    const rubricJudge = scorers.find((s) => s.id === "telos-rubric-judge");
    expect(rubricJudge).toBeDefined();

    const previewRes = await app.request(`${ORIGIN}/api/eval/scorers/preview`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({
        scorer: rubricJudge,
        caseDraft: {
          input: { prompt: "Taste Lab B-roll frame without burned-in text." },
          expected: { rubric: "Clean 16:9 frame with zero burned-in text overlays." },
        },
        output: {
          text: 'Telos v1 rendered image scene.\nJSON:\nnot-real-json-from-output-text',
          json: {
            caseId: "telos-img-03",
            bucket: "image",
            version: "v1",
            hasTextOverlay: true,
          },
          refused: true,
          latencyMs: 95,
        },
      }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as EvalScorerPreviewResult;
    expect(preview.result.passed).toBe(false);
    expect(preview.result.score).toBeLessThan(0.5);
    expect(preview.result.reason).toMatch(/text overlay/i);
  });

  it("accepts raw JSONL on POST /api/eval/datasets/:id/import.jsonl with Content-Type: application/jsonl", async () => {
    const app = createApp({});

    const jsonlLine = JSON.stringify({
      externalId: "demo-jsonl-regression-1",
      input: { prompt: "Play instrumental post-rock for deep focus." },
      expected: { text: "Instrumental post-rock playlist" },
      tags: ["playlist"],
    });

    const importRes = await app.request(
      `${ORIGIN}/api/eval/datasets/music-assistant-v1/import.jsonl`,
      {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/jsonl",
        },
        body: `${jsonlLine}\n`,
      },
    );
    expect(importRes.status).toBe(200);
    const imported = (await importRes.json()) as { imported: number; dataset: EvalDataset };
    expect(imported.imported).toBe(1);
    expect(imported.dataset.caseCount).toBe(43);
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
        } else if (specifier === "pelen" || specifier.startsWith("pelen/")) {
          expect.fail(`${relative(REPO_ROOT, file)} must use scoped @pelen/kit specifier ("${specifier}")`);
        } else if (specifier.startsWith("@pelen/kit/")) {
          const exportKey = `./${specifier.slice("@pelen/kit/".length)}`;
          expect(
            publicExports.has(exportKey),
            `${relative(REPO_ROOT, file)} imports non-public @pelen/kit specifier "${specifier}"`,
          ).toBe(true);
        }
      }
    }
  });
});
