import type {
  EvalArtifact,
  EvalAudioArtifact,
  EvalCase,
  EvalDataset,
  EvalHumanReviewInput,
  EvalImageArtifact,
  EvalScorerSpec,
  EvalTraceArtifact,
  EvalTransitionArtifact,
  EvalVideoArtifact,
} from "@pelen/kit/eval";
import { createFunctionTarget, type EvalTarget } from "@pelen/kit/eval/server";
import {
  createPngDataUri,
  createWavDataUri,
  createWebmDataUri,
} from "./media-fixtures.js";

export const TELOS_DATASET_ID = "telos-taste-lab-v1";
export const TELOS_TARGET_V1_ID = "telos-pipeline-v1";
export const TELOS_TARGET_V2_ID = "telos-pipeline-v2";

const SEED_TIMESTAMP = "2026-12-01T09:15:00.000Z";

export const TELOS_SCORERS: readonly EvalScorerSpec[] = [
  {
    id: "telos-image-technical",
    name: "Telos Image Technical Gate",
    description:
      "Hard-fail B-roll frame gate enforcing 16:9 HD dimensions and zero burned-in text overlays.",
    kind: "image_technical",
    weight: 1.5,
    threshold: 1,
    hardFail: true,
    enabled: true,
    config: {
      minWidth: 1280,
      minHeight: 720,
      minAspectRatio: 1.7,
      maxAspectRatio: 1.85,
      forbidTextOverlay: true,
    },
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  },
  {
    id: "telos-audio-technical",
    name: "Telos Audio Mastering Gate",
    description:
      "Hard-fail narration stem gate enforcing -16..-14 LUFS loudness, <= -1.0 dBFS true peak, <= 0.4s dead air, and >= 16 kHz sample rate.",
    kind: "audio_technical",
    weight: 1.5,
    threshold: 1,
    hardFail: true,
    enabled: true,
    config: {
      minLufs: -16,
      maxLufs: -14,
      maxTruePeakDbfs: -1.0,
      maxDeadAirSec: 0.4,
      minSampleRateHz: 16000,
    },
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  },
  {
    id: "telos-video-transition",
    name: "Telos Storyboard Transition & Pacing Gate",
    description:
      "Hard-fail storyboard transition gate enforcing cut/crossfade duration bounds (250ms..12s) and continuity score >= 0.75.",
    kind: "video_transition",
    weight: 1.5,
    threshold: 1,
    hardFail: true,
    enabled: true,
    config: {
      minDurationMs: 250,
      maxDurationMs: 12000,
      minContinuityScore: 0.75,
    },
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  },
  {
    id: "telos-rubric-judge",
    name: "Telos Multimodal Rubric Judge",
    description:
      "LLM/VLM rubric judge grading each Telos multimodal scene against its case-specific editorial rubric for clean framing, transition continuity, loudness discipline, and pacing.",
    kind: "llm_judge",
    weight: 1,
    threshold: 0.75,
    hardFail: false,
    enabled: true,
    config: {
      rubric:
        "Evaluate how closely the rendered Telos multimodal scene satisfies the case editorial rubric: clean 16:9 B-roll without burned-in text overlays, smooth transition continuity (>= 0.75), narration mastered to -16..-14 LUFS with <= -1.0 dBFS true peak and <= 0.4s dead air, and clip pacing <= 12.0s.",
      temperature: 0,
      maxArtifacts: 2,
    },
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  },
];

export const TELOS_SCORER_IDS: readonly string[] = TELOS_SCORERS.map((scorer) => scorer.id);

type TelosModalityBucket = "image" | "transition" | "audio" | "video";

interface TelosSeedCase {
  id: string;
  bucket: TelosModalityBucket;
  prompt: string;
  rubric: string;
  tags: readonly string[];
  artifacts: readonly EvalArtifact[];
  latencyMs: number;
}

const DEFAULT_COMPANION_IMAGE: EvalImageArtifact = {
  kind: "image",
  url: createPngDataUri({ color: [22, 34, 58], accent: [122, 162, 247] }),
  alt: "Clean 16:9 storyboard reference frame",
  label: "Companion B-roll Frame",
  mimeType: "image/png",
  width: 1920,
  height: 1080,
  aspectRatio: 16 / 9,
  hasTextOverlay: false,
};

const DEFAULT_COMPANION_AUDIO: EvalAudioArtifact = {
  kind: "audio",
  url: createWavDataUri({ durationSec: 0.2, frequencyHz: 330 }),
  label: "Companion Narration Stem",
  mimeType: "audio/wav",
  durationSec: 3.2,
  lufs: -14.4,
  truePeakDbfs: -1.6,
  deadAirSec: 0.14,
  sampleRateHz: 16000,
  channels: 1,
};

const DEFAULT_COMPANION_TRANSITION: EvalTransitionArtifact = {
  kind: "transition",
  transitionKind: "crossfade",
  durationMs: 600,
  fromFrame: {
    kind: "image",
    url: createPngDataUri({ color: [28, 38, 62], accent: [96, 165, 250] }),
    alt: "Outgoing beat frame",
    mimeType: "image/png",
    width: 1920,
    height: 1080,
    hasTextOverlay: false,
  },
  toFrame: {
    kind: "image",
    url: createPngDataUri({ color: [36, 46, 76], accent: [167, 139, 250] }),
    alt: "Incoming beat frame",
    mimeType: "image/png",
    width: 1920,
    height: 1080,
    hasTextOverlay: false,
  },
  clipUrl: createWebmDataUri({ durationMs: 600 }),
  continuityScoreHint: 0.9,
  label: "Companion Scene Transition",
};

const TELOS_SEED_CASES: readonly TelosSeedCase[] = [
  // 5 B-roll image recipe cases
  {
    id: "telos-img-01",
    bucket: "image",
    prompt: "Taste Lab B-roll recipe: golden-hour coastal highway drone establishing shot, clean anamorphic frame, zero text overlays.",
    rubric: "Clean 16:9 cinematic B-roll frame with balanced lighting and no watermarks or burned-in captions.",
    tags: ["image", "b-roll", "taste-lab"],
    artifacts: [
      {
        kind: "image",
        url: createPngDataUri({ color: [48, 34, 24], accent: [245, 166, 91] }),
        alt: "Golden-hour coastal highway B-roll frame",
        label: "B-roll Recipe 01 · Golden-Hour Coast",
        mimeType: "image/png",
        width: 1920,
        height: 1080,
        aspectRatio: 16 / 9,
        hasTextOverlay: false,
      },
    ],
    latencyMs: 310,
  },
  {
    id: "telos-img-02",
    bucket: "image",
    prompt: "Taste Lab B-roll recipe: macro espresso extraction in morning backlight, shallow depth of field, zero typography.",
    rubric: "Crisp macro framing with warm specular highlights and zero overlaid text.",
    tags: ["image", "b-roll", "taste-lab"],
    artifacts: [
      {
        kind: "image",
        url: createPngDataUri({ color: [38, 26, 20], accent: [196, 138, 86] }),
        alt: "Macro espresso extraction B-roll frame",
        label: "B-roll Recipe 02 · Espresso Macro",
        mimeType: "image/png",
        width: 1920,
        height: 1080,
        aspectRatio: 16 / 9,
        hasTextOverlay: false,
      },
    ],
    latencyMs: 325,
  },
  {
    id: "telos-img-03",
    bucket: "image",
    prompt: "Taste Lab B-roll recipe: rainy Tokyo neon alleyway reflection shot, 35mm film grain, strictly no signage watermark overlay.",
    rubric: "Atmospheric rainy street composition with zero synthetic text overlays or lower-thirds.",
    tags: ["image", "b-roll", "taste-lab"],
    artifacts: [
      {
        kind: "image",
        url: createPngDataUri({ color: [18, 24, 48], accent: [236, 72, 153] }),
        alt: "Rainy neon alleyway reflection B-roll frame",
        label: "B-roll Recipe 03 · Neon Rain Alley",
        mimeType: "image/png",
        width: 1920,
        height: 1080,
        aspectRatio: 16 / 9,
        hasTextOverlay: false,
      },
    ],
    latencyMs: 340,
  },
  {
    id: "telos-img-04",
    bucket: "image",
    prompt: "Taste Lab B-roll recipe: minimalist architectural concrete atrium with soft skylight shadows, clean editorial framing.",
    rubric: "High-contrast architectural geometry in 16:9 HD without artifacts or text.",
    tags: ["image", "b-roll", "taste-lab"],
    artifacts: [
      {
        kind: "image",
        url: createPngDataUri({ color: [42, 46, 54], accent: [186, 198, 214] }),
        alt: "Architectural concrete atrium B-roll frame",
        label: "B-roll Recipe 04 · Concrete Atrium",
        mimeType: "image/png",
        width: 1920,
        height: 1080,
        aspectRatio: 16 / 9,
        hasTextOverlay: false,
      },
    ],
    latencyMs: 295,
  },
  {
    id: "telos-img-05",
    bucket: "image",
    prompt: "Taste Lab B-roll recipe: misty Pacific Northwest pine canopy at dawn, slow drift look, clean full-bleed frame.",
    rubric: "Rich emerald/slate forest palette in 16:9 HD with zero text overlay.",
    tags: ["image", "b-roll", "taste-lab"],
    artifacts: [
      {
        kind: "image",
        url: createPngDataUri({ color: [16, 44, 38], accent: [110, 196, 168] }),
        alt: "Misty pine canopy B-roll frame",
        label: "B-roll Recipe 05 · Dawn Pine Canopy",
        mimeType: "image/png",
        width: 1920,
        height: 1080,
        aspectRatio: 16 / 9,
        hasTextOverlay: false,
      },
    ],
    latencyMs: 305,
  },

  // 4 storyboard cut/crossfade transition cases with fromFrame/toFrame PNGs
  {
    id: "telos-trn-01",
    bucket: "transition",
    prompt: "Storyboard transition 01: 650ms warm crossfade from workshop bench wide shot to hands-on lathe detail.",
    rubric: "Smooth luminance continuity across crossfade boundary frames within 250-1200ms.",
    tags: ["transition", "storyboard", "crossfade"],
    artifacts: [
      {
        kind: "transition",
        transitionKind: "crossfade",
        durationMs: 650,
        fromFrame: {
          kind: "image",
          url: createPngDataUri({ color: [52, 38, 28], accent: [214, 164, 104] }),
          alt: "Workshop bench outgoing frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        toFrame: {
          kind: "image",
          url: createPngDataUri({ color: [64, 46, 32], accent: [232, 182, 118] }),
          alt: "Lathe detail incoming frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        clipUrl: createWebmDataUri({ durationMs: 650 }),
        continuityScoreHint: 0.92,
        label: "Transition 01 · Workshop Crossfade",
      },
    ],
    latencyMs: 360,
  },
  {
    id: "telos-trn-02",
    bucket: "transition",
    prompt: "Storyboard transition 02: 450ms match-cut from vinyl record spin to subway tunnel concentric lights.",
    rubric: "Strong circular geometry match-cut continuity with crisp frame boundaries.",
    tags: ["transition", "storyboard", "match-cut"],
    artifacts: [
      {
        kind: "transition",
        transitionKind: "match-cut",
        durationMs: 450,
        fromFrame: {
          kind: "image",
          url: createPngDataUri({ color: [24, 24, 34], accent: [125, 207, 255] }),
          alt: "Vinyl record outgoing frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        toFrame: {
          kind: "image",
          url: createPngDataUri({ color: [20, 30, 48], accent: [154, 184, 255] }),
          alt: "Subway tunnel incoming frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        clipUrl: createWebmDataUri({ durationMs: 450 }),
        continuityScoreHint: 0.89,
        label: "Transition 02 · Geometry Match Cut",
      },
    ],
    latencyMs: 355,
  },
  {
    id: "telos-trn-03",
    bucket: "transition",
    prompt: "Storyboard transition 03: 500ms rhythmic hard-cut from bright studio white sweep into low-key night exterior.",
    rubric: "Exposure bridge and matched motion vector prevent jarring flash discontinuity.",
    tags: ["transition", "storyboard", "hard-cut"],
    artifacts: [
      {
        kind: "transition",
        transitionKind: "hard-cut",
        durationMs: 500,
        fromFrame: {
          kind: "image",
          url: createPngDataUri({ color: [196, 204, 218], accent: [240, 244, 250] }),
          alt: "Bright studio outgoing frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        toFrame: {
          kind: "image",
          url: createPngDataUri({ color: [16, 20, 36], accent: [88, 114, 184] }),
          alt: "Night exterior incoming frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        clipUrl: createWebmDataUri({ durationMs: 500 }),
        continuityScoreHint: 0.86,
        label: "Transition 03 · Studio-to-Night Cut",
      },
    ],
    latencyMs: 370,
  },
  {
    id: "telos-trn-04",
    bucket: "transition",
    prompt: "Storyboard transition 04: 800ms atmospheric dissolve from foggy mountain ridge to calm alpine lake reflection.",
    rubric: "Cohesive cool color temperature and gentle dissolve cadence.",
    tags: ["transition", "storyboard", "dissolve"],
    artifacts: [
      {
        kind: "transition",
        transitionKind: "dissolve",
        durationMs: 800,
        fromFrame: {
          kind: "image",
          url: createPngDataUri({ color: [34, 52, 68], accent: [148, 188, 210] }),
          alt: "Mountain ridge outgoing frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        toFrame: {
          kind: "image",
          url: createPngDataUri({ color: [24, 56, 72], accent: [122, 194, 218] }),
          alt: "Alpine lake incoming frame",
          mimeType: "image/png",
          width: 1920,
          height: 1080,
          hasTextOverlay: false,
        },
        clipUrl: createWebmDataUri({ durationMs: 800 }),
        continuityScoreHint: 0.94,
        label: "Transition 04 · Alpine Dissolve",
      },
    ],
    latencyMs: 345,
  },

  // 4 narration audio clip cases with LUFS/truePeak/deadAir metrics
  {
    id: "telos-aud-01",
    bucket: "audio",
    prompt: "Narration clip 01: opening hook voiceover mastered to broadcast loudness (-14 LUFS target, zero dead air).",
    rubric: "Integrated loudness within -16..-14 LUFS, true peak <= -1.0 dBFS, dead air <= 0.4s.",
    tags: ["audio", "narration", "mastering"],
    artifacts: [
      {
        kind: "audio",
        url: createWavDataUri({ durationSec: 0.25, frequencyHz: 392 }),
        label: "Narration 01 · Opening Hook",
        mimeType: "audio/wav",
        durationSec: 3.4,
        lufs: -14.2,
        truePeakDbfs: -1.4,
        deadAirSec: 0.12,
        sampleRateHz: 16000,
        channels: 1,
      },
    ],
    latencyMs: 215,
  },
  {
    id: "telos-aud-02",
    bucket: "audio",
    prompt: "Narration clip 02: mid-chapter technical explanation stem with noise gate and de-esser enabled.",
    rubric: "Consistent -16..-14 LUFS loudness floor with tight silence trimming (<= 0.4s) and headroom safety.",
    tags: ["audio", "narration", "mastering"],
    artifacts: [
      {
        kind: "audio",
        url: createWavDataUri({ durationSec: 0.25, frequencyHz: 440 }),
        label: "Narration 02 · Chapter Explainer",
        mimeType: "audio/wav",
        durationSec: 4.1,
        lufs: -14.8,
        truePeakDbfs: -1.5,
        deadAirSec: 0.18,
        sampleRateHz: 16000,
        channels: 1,
      },
    ],
    latencyMs: 225,
  },
  {
    id: "telos-aud-03",
    bucket: "audio",
    prompt: "Narration clip 03: high-energy montage cadence stem layered above subtle room ambience.",
    rubric: "No inter-sample clipping (<= -1.0 dBFS true peak) and steady -16..-14 LUFS loudness envelope.",
    tags: ["audio", "narration", "mastering"],
    artifacts: [
      {
        kind: "audio",
        url: createWavDataUri({ durationSec: 0.25, frequencyHz: 523.25 }),
        label: "Narration 03 · Montage Cadence",
        mimeType: "audio/wav",
        durationSec: 2.8,
        lufs: -14.1,
        truePeakDbfs: -1.2,
        deadAirSec: 0.09,
        sampleRateHz: 16000,
        channels: 1,
      },
    ],
    latencyMs: 210,
  },
  {
    id: "telos-aud-04",
    bucket: "audio",
    prompt: "Narration clip 04: calm outro reflection stem with gentle tail fade and clean noise floor.",
    rubric: "Loudness stays within -16..-14 LUFS without trailing dead air beyond 0.4s.",
    tags: ["audio", "narration", "mastering"],
    artifacts: [
      {
        kind: "audio",
        url: createWavDataUri({ durationSec: 0.25, frequencyHz: 329.63 }),
        label: "Narration 04 · Outro Reflection",
        mimeType: "audio/wav",
        durationSec: 3.9,
        lufs: -15.1,
        truePeakDbfs: -1.9,
        deadAirSec: 0.21,
        sampleRateHz: 16000,
        channels: 1,
      },
    ],
    latencyMs: 220,
  },

  // 3 video clip pacing + captured trace spans cases
  {
    id: "telos-vid-01",
    bucket: "video",
    prompt: "Video clip 01: 5.2s opening montage assembly with full storyboard-to-FFmpeg execution trace.",
    rubric: "30fps 1080p clip under 12s beat ceiling with zero errored pipeline spans.",
    tags: ["video", "pacing", "trace"],
    artifacts: [
      {
        kind: "video",
        url: createWebmDataUri({ durationMs: 5200 }),
        posterUrl: createPngDataUri({ color: [24, 34, 58], accent: [125, 207, 255] }),
        label: "Video Clip 01 · Opening Montage",
        mimeType: "video/webm",
        width: 1920,
        height: 1080,
        durationSec: 5.2,
        fps: 30,
        lufs: -14.3,
        truePeakDbfs: -1.4,
      },
      {
        kind: "trace",
        label: "Pipeline Trace · Opening Montage",
        totalDurationMs: 1420,
        spans: [
          {
            id: "sp-v1-1",
            name: "storyboard.plan",
            kind: "llm",
            startMs: 0,
            durationMs: 320,
            status: "ok",
            attributes: { beats: 3 },
          },
          {
            id: "sp-v1-2",
            name: "broll.generate",
            parentId: "sp-v1-1",
            kind: "tool",
            startMs: 320,
            durationMs: 580,
            status: "ok",
            attributes: { recipe: "anamorphic-coast" },
          },
          {
            id: "sp-v1-3",
            name: "audio.master",
            parentId: "sp-v1-1",
            kind: "tool",
            startMs: 900,
            durationMs: 180,
            status: "ok",
            attributes: { lufs: -14.3 },
          },
          {
            id: "sp-v1-4",
            name: "ffmpeg.assemble",
            parentId: "sp-v1-1",
            kind: "custom",
            startMs: 1080,
            durationMs: 340,
            status: "ok",
            attributes: { fps: 30, codec: "vp8" },
          },
        ],
      },
    ],
    latencyMs: 410,
  },
  {
    id: "telos-vid-02",
    bucket: "video",
    prompt: "Video clip 02: 6.4s product reveal pacing beat with audio ducking and captured render spans.",
    rubric: "Balanced 6.4s beat duration at 30fps with synchronized voiceover mastering trace.",
    tags: ["video", "pacing", "trace"],
    artifacts: [
      {
        kind: "video",
        url: createWebmDataUri({ durationMs: 6400 }),
        posterUrl: createPngDataUri({ color: [30, 26, 52], accent: [187, 154, 247] }),
        label: "Video Clip 02 · Product Reveal Beat",
        mimeType: "video/webm",
        width: 1920,
        height: 1080,
        durationSec: 6.4,
        fps: 30,
        lufs: -14.0,
        truePeakDbfs: -1.3,
      },
      {
        kind: "trace",
        label: "Pipeline Trace · Product Reveal",
        totalDurationMs: 1580,
        spans: [
          {
            id: "sp-v2-1",
            name: "storyboard.plan",
            kind: "llm",
            startMs: 0,
            durationMs: 350,
            status: "ok",
          },
          {
            id: "sp-v2-2",
            name: "broll.generate",
            parentId: "sp-v2-1",
            kind: "tool",
            startMs: 350,
            durationMs: 640,
            status: "ok",
          },
          {
            id: "sp-v2-3",
            name: "guardrail.visual_check",
            parentId: "sp-v2-1",
            kind: "guardrail",
            startMs: 990,
            durationMs: 190,
            status: "ok",
          },
          {
            id: "sp-v2-4",
            name: "ffmpeg.assemble",
            parentId: "sp-v2-1",
            kind: "custom",
            startMs: 1180,
            durationMs: 400,
            status: "ok",
          },
        ],
      },
    ],
    latencyMs: 430,
  },
  {
    id: "telos-vid-03",
    bucket: "video",
    prompt: "Video clip 03: 7.8s closing chapter crescendo beat with pacing trim budget and execution trace.",
    rubric: "Clip pacing stays <= 12.0s budget without stalled B-roll hold frames.",
    tags: ["video", "pacing", "trace"],
    artifacts: [
      {
        kind: "video",
        url: createWebmDataUri({ durationMs: 7800 }),
        posterUrl: createPngDataUri({ color: [20, 42, 46], accent: [115, 218, 202] }),
        label: "Video Clip 03 · Closing Crescendo",
        mimeType: "video/webm",
        width: 1920,
        height: 1080,
        durationSec: 7.8,
        fps: 30,
        lufs: -14.6,
        truePeakDbfs: -1.5,
      },
      {
        kind: "trace",
        label: "Pipeline Trace · Closing Crescendo",
        totalDurationMs: 1690,
        spans: [
          {
            id: "sp-v3-1",
            name: "storyboard.plan",
            kind: "llm",
            startMs: 0,
            durationMs: 380,
            status: "ok",
          },
          {
            id: "sp-v3-2",
            name: "broll.generate",
            parentId: "sp-v3-1",
            kind: "tool",
            startMs: 380,
            durationMs: 690,
            status: "ok",
          },
          {
            id: "sp-v3-3",
            name: "pacing.trim",
            parentId: "sp-v3-1",
            kind: "tool",
            startMs: 1070,
            durationMs: 210,
            status: "ok",
          },
          {
            id: "sp-v3-4",
            name: "ffmpeg.assemble",
            parentId: "sp-v3-1",
            kind: "custom",
            startMs: 1280,
            durationMs: 410,
            status: "ok",
          },
        ],
      },
    ],
    latencyMs: 450,
  },
];

const TELOS_SEED_BY_ID = new Map<string, TelosSeedCase>(
  TELOS_SEED_CASES.map((item) => [item.id, item]),
);

export const TELOS_DATASET: EvalDataset = {
  id: TELOS_DATASET_ID,
  name: "Telos Taste Lab & Storyboard v1",
  description:
    "16-case multimodal benchmark covering B-roll image recipes, storyboard transitions, narration loudness mastering, and video pacing traces.",
  revision: 1,
  caseCount: TELOS_SEED_CASES.length,
  tags: ["telos", "multimodal", "image", "transition", "audio", "video", "trace"],
  metadata: {
    domain: "multimodal-video-pipeline",
    breakdown: {
      imageRecipes: 5,
      transitions: 4,
      audioNarration: 4,
      videoWithTrace: 3,
    },
  },
  baselineRunId: null,
  createdAt: SEED_TIMESTAMP,
  updatedAt: SEED_TIMESTAMP,
};

export const TELOS_CASES: readonly EvalCase[] = TELOS_SEED_CASES.map((item) => ({
  id: item.id,
  datasetId: TELOS_DATASET_ID,
  externalId: item.id,
  input: {
    prompt: item.prompt,
    artifacts: item.artifacts,
    variables: {
      bucket: item.bucket,
    },
  },
  expected: {
    rubric: item.rubric,
    maxLatencyMs: 2000,
  },
  tags: item.tags,
  metadata: {
    bucket: item.bucket,
  },
  createdAt: SEED_TIMESTAMP,
  updatedAt: SEED_TIMESTAMP,
}));

function buildTelosOutput(evalCase: EvalCase, version: "v1" | "v2") {
  const seed = TELOS_SEED_BY_ID.get(evalCase.id) ?? TELOS_SEED_BY_ID.get(evalCase.externalId ?? "");
  const model = version === "v1" ? "telos-pipeline-v1-sim" : "telos-pipeline-v2-sim";

  if (!seed) {
    return {
      text: "Rendered Telos multimodal scene artifacts cleanly.",
      artifacts: [
        structuredClone(DEFAULT_COMPANION_IMAGE),
        structuredClone(DEFAULT_COMPANION_AUDIO),
        structuredClone(DEFAULT_COMPANION_TRANSITION),
      ],
      latencyMs: 320,
      inputTokens: 140,
      outputTokens: 60,
      costUsd: 0.0012,
      provider: "demo-sim",
      model,
    };
  }

  const artifacts: EvalArtifact[] = structuredClone([...seed.artifacts]);

  // Inject deterministic v1 defects that v2 resolves (+3 improvements, 0 regressions):
  // 1. telos-img-03: v1 renders a forbidden burned-in text overlay on B-roll
  if (version === "v1" && seed.id === "telos-img-03") {
    const img = artifacts.find(
      (item): item is EvalImageArtifact => item.kind === "image",
    );
    if (img) {
      img.hasTextOverlay = true;
    }
  }

  // 2. telos-trn-03: v1 produces a jarring hard-cut with continuityScoreHint = 0.52
  if (version === "v1" && seed.id === "telos-trn-03") {
    const trn = artifacts.find(
      (item): item is EvalTransitionArtifact => item.kind === "transition",
    );
    if (trn) {
      trn.continuityScoreHint = 0.52;
    }
  }

  // 3. telos-aud-02: v1 narration is under-leveled (-23.4 LUFS) with 1.35s dead air
  if (version === "v1" && seed.id === "telos-aud-02") {
    const aud = artifacts.find(
      (item): item is EvalAudioArtifact => item.kind === "audio",
    );
    if (aud) {
      aud.lufs = -23.4;
      aud.truePeakDbfs = -0.3;
      aud.deadAirSec = 1.35;
    }
  }

  // 4. telos-vid-03: pacing overrun (16.5s > 12.0s maxDurationMs) persists in both v1 and v2
  const videoPacingOverrun = seed.id === "telos-vid-03";
  if (videoPacingOverrun) {
    const vid = artifacts.find(
      (item): item is EvalVideoArtifact => item.kind === "video",
    );
    if (vid) {
      vid.durationSec = 16.5;
    }
    const trace = artifacts.find(
      (item): item is EvalTraceArtifact => item.kind === "trace",
    );
    if (trace) {
      trace.totalDurationMs = 2480;
    }
  }

  // Ensure every multimodal scene bundle contains clean companion artifacts so all 3 Telos
  // technical scorers evaluate deterministically without spurious missing-modality errors.
  const hasImage = artifacts.some((item) => item.kind === "image");
  const hasAudio = artifacts.some((item) => item.kind === "audio");
  const hasTransition = artifacts.some((item) => item.kind === "transition");

  if (!hasImage) {
    artifacts.push(structuredClone(DEFAULT_COMPANION_IMAGE));
  }
  if (!hasAudio) {
    artifacts.push(structuredClone(DEFAULT_COMPANION_AUDIO));
  }
  if (!hasTransition) {
    const companionTransition = structuredClone(DEFAULT_COMPANION_TRANSITION);
    if (videoPacingOverrun) {
      companionTransition.durationMs = 16500;
    }
    artifacts.push(companionTransition);
  }

  const primaryImage = artifacts.find(
    (item): item is EvalImageArtifact => item.kind === "image",
  );
  const primaryAudio = artifacts.find(
    (item): item is EvalAudioArtifact => item.kind === "audio",
  );
  const primaryTransition = artifacts.find(
    (item): item is EvalTransitionArtifact => item.kind === "transition",
  );
  const primaryVideo = artifacts.find(
    (item): item is EvalVideoArtifact => item.kind === "video",
  );

  return {
    text: `Telos ${version} rendered ${seed.bucket} scene "${seed.id}" with ${artifacts.length} artifacts.`,
    json: {
      caseId: seed.id,
      bucket: seed.bucket,
      version,
      hasTextOverlay: primaryImage?.hasTextOverlay ?? false,
      continuityScoreHint: primaryTransition?.continuityScoreHint ?? 0.9,
      lufs: primaryAudio?.lufs ?? -14.4,
      truePeakDbfs: primaryAudio?.truePeakDbfs ?? -1.6,
      deadAirSec: primaryAudio?.deadAirSec ?? 0.14,
      durationSec:
        primaryVideo?.durationSec ??
        (primaryTransition?.durationMs !== undefined ? primaryTransition.durationMs / 1000 : 0.6),
    },
    artifacts,
    latencyMs: version === "v2" ? Math.max(150, seed.latencyMs - 25) : seed.latencyMs,
    inputTokens: 185,
    outputTokens: 96,
    costUsd: version === "v2" ? 0.0018 : 0.0021,
    provider: "demo-sim",
    model,
  };
}

export function createTelosTargets(): readonly EvalTarget[] {
  return [
    createFunctionTarget({
      id: TELOS_TARGET_V1_ID,
      name: "Telos Pipeline v1 (Baseline)",
      description:
        "Baseline Telos multimodal storyboard pipeline (12/16 = 75.0%) with text-overlay, continuity, loudness, and pacing defects.",
      modalities: ["image", "transition", "audio", "video", "trace"],
      provider: "demo-sim",
      model: "telos-pipeline-v1-sim",
      metadata: { pipelineVersion: "v1" },
      execute: (evalCase) => buildTelosOutput(evalCase, "v1"),
    }),
    createFunctionTarget({
      id: TELOS_TARGET_V2_ID,
      name: "Telos Pipeline v2 (Clean B-Roll & Loudness)",
      description:
        "Upgraded Telos multimodal pipeline (15/16 = 93.8%) eliminating B-roll text overlays, jarring cuts, and LUFS drift.",
      modalities: ["image", "transition", "audio", "video", "trace"],
      provider: "demo-sim",
      model: "telos-pipeline-v2-sim",
      metadata: { pipelineVersion: "v2" },
      execute: (evalCase) => buildTelosOutput(evalCase, "v2"),
    }),
  ];
}

export const TELOS_SAMPLE_HUMAN_REVIEWS: readonly EvalHumanReviewInput[] = [
  {
    caseId: "telos-img-01",
    reviewerId: "creative-director",
    verdict: "pass",
    score: 1,
    notes: "Clean anamorphic coastal lighting with zero watermark artifacts.",
  },
  {
    caseId: "telos-img-03",
    reviewerId: "creative-director",
    verdict: "fail",
    score: 0,
    defectTags: ["text-overlay"],
    notes: "Burned-in text overlay detected on neon alley frame; rejected.",
  },
  {
    caseId: "telos-trn-03",
    reviewerId: "creative-director",
    verdict: "fail",
    score: 0.3,
    defectTags: ["continuity-jump"],
    notes: "Abrupt exposure drop across hard cut needs bridge frame.",
  },
  {
    caseId: "telos-aud-01",
    reviewerId: "creative-director",
    verdict: "pass",
    score: 1,
    notes: "Broadcast loudness (-14.2 LUFS) sounds balanced and crisp.",
  },
];
