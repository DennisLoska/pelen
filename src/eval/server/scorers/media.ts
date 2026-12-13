import {
  safeArtifactUrl,
  type EvalAudioArtifact,
  type EvalImageArtifact,
  type EvalScorerKind,
  type EvalTransitionArtifact,
  type EvalVideoArtifact,
} from "../../index.js";
import { buildResult, resolveThreshold, toStringArray } from "./helpers.js";
import type { EvalScorerContext, EvalScorerFn } from "./types.js";

interface TechnicalCheck {
  name: string;
  passed: boolean;
  message: string;
}

type MediaDataUriModality = "image" | "audio" | "video";

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function safeMediaArtifactUrl(url: string, modality: MediaDataUriModality): string | null {
  const safe = safeArtifactUrl(url, { allowDataUri: true });
  if (safe === null) {
    return null;
  }
  const lower = safe.toLowerCase();
  if (lower.startsWith("data:") && !lower.startsWith(`data:${modality}/`)) {
    return null;
  }
  return safe;
}

function summarizeChecks(
  label: string,
  checks: readonly TechnicalCheck[],
  threshold: number,
): { score: number; passed: boolean; reason: string; failedChecks: string[] } {
  if (checks.length === 0) {
    return {
      score: 1,
      passed: 1 >= threshold,
      reason: `${label} artifact URL validated.`,
      failedChecks: [],
    };
  }

  const failed = checks.filter((check) => !check.passed);
  const passedCount = checks.length - failed.length;
  const score = passedCount / checks.length;
  const passed = score >= threshold;
  const reason =
    failed.length === 0
      ? `${label} technical checks passed (${passedCount}/${checks.length}).`
      : `${label} technical checks failed: ${failed.map((c) => c.message).join("; ")}.`;

  return {
    score,
    passed,
    reason,
    failedChecks: failed.map((c) => c.name),
  };
}

/**
 * Technical media Eval Scorer (`image_technical`) that checks the first image artifact's URL safety, dimensions, aspect ratio and text overlay flag.
 *
 * @param ctx - Scorer context with the case, target output and spec.
 * @returns A result scoring the share of configured checks that pass, with per-check details.
 * @remarks Config: `minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `minAspectRatio`, `maxAspectRatio` and `forbidTextOverlay`. Reads metadata already on the artifact; no media binaries are decoded. A missing artifact or unsafe URL scores `0`.
 * @example
 * ```ts
 * import type { EvalCase, EvalScorerSpec } from "@pelen/kit/eval";
 * import { scoreImageTechnical } from "@pelen/kit/eval/server";
 *
 * declare const evalCase: EvalCase;
 *
 * const spec: EvalScorerSpec = {
 *   id: "image-technical",
 *   name: "Hero image specs",
 *   kind: "image_technical",
 *   weight: 1,
 *   threshold: 1,
 *   hardFail: true,
 *   enabled: true,
 *   config: { minWidth: 1024, minAspectRatio: 1.7, forbidTextOverlay: true },
 * };
 * const result = await scoreImageTechnical({
 *   evalCase,
 *   spec,
 *   output: {
 *     latencyMs: 3_200,
 *     artifacts: [{ kind: "image", url: "https://example.com/hero.png", width: 1920, height: 1080 }],
 *   },
 *   signal: AbortSignal.timeout(5_000),
 * });
 * console.log(result.passed, result.reason);
 * ```
 */
export const scoreImageTechnical: EvalScorerFn = ({ output, spec }: EvalScorerContext) => {
  const start = performance.now();
  const threshold = resolveThreshold(spec);
  const image = output.artifacts?.find(
    (artifact): artifact is EvalImageArtifact => artifact.kind === "image",
  );

  if (image === undefined) {
    return buildResult(spec, start, 0, false, "No image artifact found in output.", {
      checks: [],
    });
  }

  const safeUrl = safeMediaArtifactUrl(image.url, "image");
  if (safeUrl === null) {
    return buildResult(
      spec,
      start,
      0,
      false,
      "Image artifact URL failed safety validation.",
      { urlValid: false, checks: [] },
    );
  }

  const checks: TechnicalCheck[] = [];
  const minWidth = finiteNumber(spec.config.minWidth);
  const maxWidth = finiteNumber(spec.config.maxWidth);
  const minHeight = finiteNumber(spec.config.minHeight);
  const maxHeight = finiteNumber(spec.config.maxHeight);
  const minAspectRatio = finiteNumber(spec.config.minAspectRatio);
  const maxAspectRatio = finiteNumber(spec.config.maxAspectRatio);
  const forbidTextOverlay = spec.config.forbidTextOverlay === true;

  const width = finiteNumber(image.width);
  const height = finiteNumber(image.height);
  const computedAspect =
    finiteNumber(image.aspectRatio) ??
    (width !== undefined && height !== undefined && height > 0 ? width / height : undefined);

  if (minWidth !== undefined) {
    const ok = width !== undefined && width >= minWidth;
    checks.push({
      name: "minWidth",
      passed: ok,
      message: ok
        ? `width ${width} >= ${minWidth}`
        : `image width (${width ?? "missing"}) is below minimum width ${minWidth}`,
    });
  }

  if (maxWidth !== undefined) {
    const ok = width !== undefined && width <= maxWidth;
    checks.push({
      name: "maxWidth",
      passed: ok,
      message: ok
        ? `width ${width} <= ${maxWidth}`
        : `image width (${width ?? "missing"}) exceeds maximum width ${maxWidth}`,
    });
  }

  if (minHeight !== undefined) {
    const ok = height !== undefined && height >= minHeight;
    checks.push({
      name: "minHeight",
      passed: ok,
      message: ok
        ? `height ${height} >= ${minHeight}`
        : `image height (${height ?? "missing"}) is below minimum height ${minHeight}`,
    });
  }

  if (maxHeight !== undefined) {
    const ok = height !== undefined && height <= maxHeight;
    checks.push({
      name: "maxHeight",
      passed: ok,
      message: ok
        ? `height ${height} <= ${maxHeight}`
        : `image height (${height ?? "missing"}) exceeds maximum height ${maxHeight}`,
    });
  }

  if (minAspectRatio !== undefined) {
    const ok = computedAspect !== undefined && computedAspect >= minAspectRatio;
    checks.push({
      name: "minAspectRatio",
      passed: ok,
      message: ok
        ? `aspect ratio ${computedAspect.toFixed(3)} >= ${minAspectRatio}`
        : `aspect ratio (${computedAspect !== undefined ? computedAspect.toFixed(3) : "missing"}) is below minimum ${minAspectRatio}`,
    });
  }

  if (maxAspectRatio !== undefined) {
    const ok = computedAspect !== undefined && computedAspect <= maxAspectRatio;
    checks.push({
      name: "maxAspectRatio",
      passed: ok,
      message: ok
        ? `aspect ratio ${computedAspect.toFixed(3)} <= ${maxAspectRatio}`
        : `aspect ratio (${computedAspect !== undefined ? computedAspect.toFixed(3) : "missing"}) exceeds maximum ${maxAspectRatio}`,
    });
  }

  if (forbidTextOverlay) {
    const ok = image.hasTextOverlay !== true;
    checks.push({
      name: "forbidTextOverlay",
      passed: ok,
      message: ok ? "no text overlay detected" : "forbidden text overlay detected on image",
    });
  }

  const summary = summarizeChecks("Image", checks, threshold);
  return buildResult(spec, start, summary.score, summary.passed, summary.reason, {
    urlValid: true,
    width,
    height,
    aspectRatio: computedAspect,
    hasTextOverlay: image.hasTextOverlay,
    checks,
    failedChecks: summary.failedChecks,
  });
};

/**
 * Technical media Eval Scorer (`audio_technical`) that checks the first audio artifact's URL safety, loudness, true peak, dead air, duration and sample rate.
 *
 * @param ctx - Scorer context with the case, target output and spec.
 * @returns A result scoring the share of configured checks that pass, with per-check details.
 * @remarks Config: `minLufs`, `maxLufs`, `maxTruePeakDbfs`, `maxDeadAirSec`, `minDurationSec`, `maxDurationSec` and `minSampleRateHz`. Reads metadata already on the artifact; no media binaries are decoded. A missing artifact or unsafe URL scores `0`.
 * @example
 * ```ts
 * import type { EvalCase, EvalScorerSpec } from "@pelen/kit/eval";
 * import { scoreAudioTechnical } from "@pelen/kit/eval/server";
 *
 * declare const evalCase: EvalCase;
 *
 * const spec: EvalScorerSpec = {
 *   id: "audio-technical",
 *   name: "Voice loudness",
 *   kind: "audio_technical",
 *   weight: 1,
 *   threshold: 1,
 *   hardFail: false,
 *   enabled: true,
 *   config: { minLufs: -16, maxLufs: -12, maxTruePeakDbfs: -1 },
 * };
 * const result = await scoreAudioTechnical({
 *   evalCase,
 *   spec,
 *   output: {
 *     latencyMs: 4_100,
 *     artifacts: [{ kind: "audio", url: "https://example.com/voice.mp3", lufs: -14, truePeakDbfs: -1.5 }],
 *   },
 *   signal: AbortSignal.timeout(5_000),
 * });
 * console.log(result.passed, result.reason);
 * ```
 */
export const scoreAudioTechnical: EvalScorerFn = ({ output, spec }: EvalScorerContext) => {
  const start = performance.now();
  const threshold = resolveThreshold(spec);
  const audio = output.artifacts?.find(
    (artifact): artifact is EvalAudioArtifact => artifact.kind === "audio",
  );

  if (audio === undefined) {
    return buildResult(spec, start, 0, false, "No audio artifact found in output.", {
      checks: [],
    });
  }

  const safeUrl = safeMediaArtifactUrl(audio.url, "audio");
  if (safeUrl === null) {
    return buildResult(
      spec,
      start,
      0,
      false,
      "Audio artifact URL failed safety validation.",
      { urlValid: false, checks: [] },
    );
  }

  const checks: TechnicalCheck[] = [];
  const minLufs = finiteNumber(spec.config.minLufs);
  const maxLufs = finiteNumber(spec.config.maxLufs);
  const maxTruePeakDbfs = finiteNumber(spec.config.maxTruePeakDbfs);
  const maxDeadAirSec = finiteNumber(spec.config.maxDeadAirSec);
  const minDurationSec = finiteNumber(spec.config.minDurationSec);
  const maxDurationSec = finiteNumber(spec.config.maxDurationSec);
  const minSampleRateHz = finiteNumber(spec.config.minSampleRateHz);

  const lufs = finiteNumber(audio.lufs);
  const truePeakDbfs = finiteNumber(audio.truePeakDbfs);
  const deadAirSec = finiteNumber(audio.deadAirSec);
  const durationSec = finiteNumber(audio.durationSec);
  const sampleRateHz = finiteNumber(audio.sampleRateHz);

  if (minLufs !== undefined) {
    const ok = lufs !== undefined && lufs >= minLufs;
    checks.push({
      name: "minLufs",
      passed: ok,
      message: ok
        ? `LUFS ${lufs} >= ${minLufs}`
        : `audio loudness (${lufs ?? "missing"} LUFS) is below minimum ${minLufs} LUFS`,
    });
  }

  if (maxLufs !== undefined) {
    const ok = lufs !== undefined && lufs <= maxLufs;
    checks.push({
      name: "maxLufs",
      passed: ok,
      message: ok
        ? `LUFS ${lufs} <= ${maxLufs}`
        : `audio loudness (${lufs ?? "missing"} LUFS) exceeds maximum ${maxLufs} LUFS`,
    });
  }

  if (maxTruePeakDbfs !== undefined) {
    const ok = truePeakDbfs !== undefined && truePeakDbfs <= maxTruePeakDbfs;
    checks.push({
      name: "maxTruePeakDbfs",
      passed: ok,
      message: ok
        ? `true peak ${truePeakDbfs} dBFS <= ${maxTruePeakDbfs} dBFS`
        : `true peak (${truePeakDbfs ?? "missing"} dBFS) exceeds maximum ${maxTruePeakDbfs} dBFS`,
    });
  }

  if (maxDeadAirSec !== undefined) {
    const ok = deadAirSec !== undefined && deadAirSec <= maxDeadAirSec;
    checks.push({
      name: "maxDeadAirSec",
      passed: ok,
      message: ok
        ? `dead air ${deadAirSec}s <= ${maxDeadAirSec}s`
        : `dead air (${deadAirSec ?? "missing"}s) exceeds maximum ${maxDeadAirSec}s`,
    });
  }

  if (minDurationSec !== undefined) {
    const ok = durationSec !== undefined && durationSec >= minDurationSec;
    checks.push({
      name: "minDurationSec",
      passed: ok,
      message: ok
        ? `duration ${durationSec}s >= ${minDurationSec}s`
        : `duration (${durationSec ?? "missing"}s) is below minimum ${minDurationSec}s`,
    });
  }

  if (maxDurationSec !== undefined) {
    const ok = durationSec !== undefined && durationSec <= maxDurationSec;
    checks.push({
      name: "maxDurationSec",
      passed: ok,
      message: ok
        ? `duration ${durationSec}s <= ${maxDurationSec}s`
        : `duration (${durationSec ?? "missing"}s) exceeds maximum ${maxDurationSec}s`,
    });
  }

  if (minSampleRateHz !== undefined) {
    const ok = sampleRateHz !== undefined && sampleRateHz >= minSampleRateHz;
    checks.push({
      name: "minSampleRateHz",
      passed: ok,
      message: ok
        ? `sample rate ${sampleRateHz}Hz >= ${minSampleRateHz}Hz`
        : `sample rate (${sampleRateHz ?? "missing"}Hz) is below minimum ${minSampleRateHz}Hz`,
    });
  }

  const summary = summarizeChecks("Audio", checks, threshold);
  return buildResult(spec, start, summary.score, summary.passed, summary.reason, {
    urlValid: true,
    lufs,
    truePeakDbfs,
    deadAirSec,
    durationSec,
    sampleRateHz,
    checks,
    failedChecks: summary.failedChecks,
  });
};

/**
 * Technical media Eval Scorer (`video_transition`) that checks video and transition artifacts for URL safety, transition kind, duration, frame rate, continuity and boundary frames.
 *
 * @param ctx - Scorer context with the case, target output and spec.
 * @returns A result scoring the share of configured checks that pass, with per-check details.
 * @remarks Config: `minDurationMs`, `maxDurationMs`, `minFps`, `allowedTransitionKinds`, `minContinuityScore` and `requireFrames`. Reads metadata already on the artifacts; no media binaries are decoded.
 * @example
 * ```ts
 * import type { EvalCase, EvalScorerSpec } from "@pelen/kit/eval";
 * import { scoreVideoTransition } from "@pelen/kit/eval/server";
 *
 * declare const evalCase: EvalCase;
 *
 * const spec: EvalScorerSpec = {
 *   id: "video-transition",
 *   name: "Crossfade timing",
 *   kind: "video_transition",
 *   weight: 1,
 *   threshold: 1,
 *   hardFail: false,
 *   enabled: true,
 *   config: { allowedTransitionKinds: ["crossfade"], maxDurationMs: 800 },
 * };
 * const result = await scoreVideoTransition({
 *   evalCase,
 *   spec,
 *   output: {
 *     latencyMs: 5_000,
 *     artifacts: [{ kind: "transition", transitionKind: "crossfade", durationMs: 600 }],
 *   },
 *   signal: AbortSignal.timeout(5_000),
 * });
 * console.log(result.passed, result.reason);
 * ```
 */
export const scoreVideoTransition: EvalScorerFn = ({ output, spec }: EvalScorerContext) => {
  const start = performance.now();
  const threshold = resolveThreshold(spec);
  const video = output.artifacts?.find(
    (artifact): artifact is EvalVideoArtifact => artifact.kind === "video",
  );
  const transition = output.artifacts?.find(
    (artifact): artifact is EvalTransitionArtifact => artifact.kind === "transition",
  );

  if (video === undefined && transition === undefined) {
    return buildResult(spec, start, 0, false, "No video or transition artifact found in output.", {
      checks: [],
    });
  }

  if (video !== undefined) {
    if (safeMediaArtifactUrl(video.url, "video") === null) {
      return buildResult(spec, start, 0, false, "Video artifact URL failed safety validation.", {
        urlValid: false,
        checks: [],
      });
    }
    if (
      video.posterUrl !== undefined &&
      safeMediaArtifactUrl(video.posterUrl, "image") === null
    ) {
      return buildResult(
        spec,
        start,
        0,
        false,
        "Video poster URL failed safety validation.",
        { urlValid: false, checks: [] },
      );
    }
  }

  if (transition !== undefined) {
    if (
      transition.clipUrl !== undefined &&
      safeMediaArtifactUrl(transition.clipUrl, "video") === null
    ) {
      return buildResult(
        spec,
        start,
        0,
        false,
        "Transition clip URL failed safety validation.",
        { urlValid: false, checks: [] },
      );
    }
    if (
      transition.fromFrame !== undefined &&
      safeMediaArtifactUrl(transition.fromFrame.url, "image") === null
    ) {
      return buildResult(
        spec,
        start,
        0,
        false,
        "Transition fromFrame URL failed safety validation.",
        { urlValid: false, checks: [] },
      );
    }
    if (
      transition.toFrame !== undefined &&
      safeMediaArtifactUrl(transition.toFrame.url, "image") === null
    ) {
      return buildResult(
        spec,
        start,
        0,
        false,
        "Transition toFrame URL failed safety validation.",
        { urlValid: false, checks: [] },
      );
    }
  }

  const checks: TechnicalCheck[] = [];
  const minDurationMs = finiteNumber(spec.config.minDurationMs);
  const maxDurationMs = finiteNumber(spec.config.maxDurationMs);
  const minFps = finiteNumber(spec.config.minFps);
  const allowedTransitionKinds = toStringArray(spec.config.allowedTransitionKinds);
  const minContinuityScore = finiteNumber(spec.config.minContinuityScore);
  const requireFrames = spec.config.requireFrames === true;

  const durationMs =
    finiteNumber(transition?.durationMs) ??
    (finiteNumber(video?.durationSec) !== undefined
      ? (video?.durationSec as number) * 1000
      : undefined);
  const fps = finiteNumber(video?.fps);
  const continuityScore = finiteNumber(transition?.continuityScoreHint);

  if (minDurationMs !== undefined) {
    const ok = durationMs !== undefined && durationMs >= minDurationMs;
    checks.push({
      name: "minDurationMs",
      passed: ok,
      message: ok
        ? `duration ${durationMs}ms >= ${minDurationMs}ms`
        : `transition duration (${durationMs ?? "missing"}ms) is below minimum ${minDurationMs}ms`,
    });
  }

  if (maxDurationMs !== undefined) {
    const ok = durationMs !== undefined && durationMs <= maxDurationMs;
    checks.push({
      name: "maxDurationMs",
      passed: ok,
      message: ok
        ? `duration ${durationMs}ms <= ${maxDurationMs}ms`
        : `transition duration (${durationMs ?? "missing"}ms) exceeds maximum ${maxDurationMs}ms`,
    });
  }

  if (minFps !== undefined) {
    const ok = fps !== undefined && fps >= minFps;
    checks.push({
      name: "minFps",
      passed: ok,
      message: ok
        ? `fps ${fps} >= ${minFps}`
        : `video frame rate (${fps ?? "missing"} fps) is below minimum ${minFps} fps`,
    });
  }

  if (allowedTransitionKinds.length > 0) {
    const kind = transition?.transitionKind;
    const ok = typeof kind === "string" && allowedTransitionKinds.includes(kind);
    checks.push({
      name: "allowedTransitionKinds",
      passed: ok,
      message: ok
        ? `transition kind "${kind}" is allowed`
        : `transition kind "${kind ?? "missing"}" is not in allowed kinds [${allowedTransitionKinds.join(", ")}]`,
    });
  }

  if (minContinuityScore !== undefined) {
    const ok = continuityScore !== undefined && continuityScore >= minContinuityScore;
    checks.push({
      name: "minContinuityScore",
      passed: ok,
      message: ok
        ? `continuity score ${continuityScore} >= ${minContinuityScore}`
        : `continuity score (${continuityScore ?? "missing"}) is below minimum ${minContinuityScore}`,
    });
  }

  if (requireFrames) {
    const ok = transition?.fromFrame !== undefined && transition?.toFrame !== undefined;
    checks.push({
      name: "requireFrames",
      passed: ok,
      message: ok
        ? "both fromFrame and toFrame boundary images present"
        : "missing required transition boundary frames (fromFrame and toFrame)",
    });
  }

  const summary = summarizeChecks("Video transition", checks, threshold);
  return buildResult(spec, start, summary.score, summary.passed, summary.reason, {
    urlValid: true,
    transitionKind: transition?.transitionKind,
    durationMs,
    fps,
    continuityScoreHint: continuityScore,
    hasFromFrame: transition?.fromFrame !== undefined,
    hasToFrame: transition?.toFrame !== undefined,
    checks,
    failedChecks: summary.failedChecks,
  });
};

/**
 * Eval Scorer kinds implemented by the technical media scorers in {@link MEDIA_TECHNICAL_SCORERS}.
 */
export type MediaTechnicalScorerKind = Extract<
  EvalScorerKind,
  "image_technical" | "audio_technical" | "video_transition"
>;

/**
 * Built-in technical media Eval Scorer functions keyed by kind, as registered by {@link createDefaultScorerRegistry}.
 */
export const MEDIA_TECHNICAL_SCORERS: Readonly<Record<MediaTechnicalScorerKind, EvalScorerFn>> = {
  image_technical: scoreImageTechnical,
  audio_technical: scoreAudioTechnical,
  video_transition: scoreVideoTransition,
};
