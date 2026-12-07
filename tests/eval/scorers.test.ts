import { describe, expect, it, vi } from "vitest";

import type {
  Router,
  StructuredCompletion,
  StructuredRequest,
} from "../../src/ai/index.js";
import type {
  EvalAudioArtifact,
  EvalCase,
  EvalImageArtifact,
  EvalJsonArtifact,
  EvalScorerKind,
  EvalScorerSpec,
  EvalTargetOutput,
  EvalTransitionArtifact,
  EvalVideoArtifact,
} from "../../src/eval/index.js";
import { EvalEngineError } from "../../src/eval/server/errors.js";
import {
  scoreAudioTechnical,
  scoreImageTechnical,
  scoreVideoTransition,
} from "../../src/eval/server/scorers/media.js";
import { createDefaultScorerRegistry } from "../../src/eval/server/scorers/registry.js";
import type { EvalScorerContext, EvalScorerFn } from "../../src/eval/server/scorers/types.js";

const TINY_PNG_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const TINY_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";

const TINY_WEBM_DATA_URI =
  "data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYEC";

function makeCase(overrides: Partial<EvalCase> = {}): EvalCase {
  const now = "2026-12-07T12:00:00.000Z";
  return {
    id: "case-1",
    datasetId: "ds-1",
    input: { prompt: "Test input prompt" },
    expected: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeOutput(overrides: Partial<EvalTargetOutput> = {}): EvalTargetOutput {
  return {
    text: "",
    latencyMs: 120,
    ...overrides,
  };
}

function makeSpec(
  kind: EvalScorerKind,
  overrides: Partial<EvalScorerSpec> = {},
): EvalScorerSpec {
  return {
    id: `scorer-${kind}`,
    name: `Scorer ${kind}`,
    kind,
    weight: 1,
    threshold: 0.7,
    hardFail: false,
    enabled: true,
    config: {},
    ...overrides,
  };
}

function makeCtx(
  spec: EvalScorerSpec,
  evalCase: EvalCase,
  output: EvalTargetOutput,
): EvalScorerContext {
  return {
    evalCase,
    output,
    spec,
    signal: new AbortController().signal,
  };
}

function makeMockRouter(): Pick<Router, "completeObject"> {
  const completeObject = vi.fn(
    async <T,>(request: StructuredRequest<T>): Promise<StructuredCompletion<T>> => ({
      value: {
        score: 0.9,
        passed: true,
        reason: "Mock judge approval",
      } as T,
      mode: "json_schema",
      completion: {
        route: {
          provider: request.provider ?? "openai",
          model: request.model ?? "gpt-4o-mini",
        },
        text: JSON.stringify({ score: 0.9, passed: true, reason: "Mock judge approval" }),
        toolCalls: [],
        finishReason: "stop",
      },
    }),
  );
  return { completeObject: completeObject as Router["completeObject"] };
}

async function runScorer(
  spec: EvalScorerSpec,
  evalCase: EvalCase,
  output: EvalTargetOutput,
) {
  const registry = createDefaultScorerRegistry({ router: makeMockRouter() });
  const scorer = registry.resolve(spec);
  return scorer(makeCtx(spec, evalCase, output));
}

describe("deterministic scorers", () => {
  describe("exact_match", () => {
    it("matches case-sensitively and trims whitespace by default or when configured", async () => {
      const spec = makeSpec("exact_match", {
        hardFail: true,
        config: { caseSensitive: true, trim: true },
      });
      const evalCase = makeCase({ expected: { text: "Hello World" } });

      const pass = await runScorer(spec, evalCase, makeOutput({ text: "  Hello World  " }));
      expect(pass.scorerId).toBe(spec.id);
      expect(pass.scorerName).toBe(spec.name);
      expect(pass.kind).toBe("exact_match");
      expect(pass.hardFail).toBe(true);
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);
      expect(pass.latencyMs).toBeGreaterThanOrEqual(0);
      expect(pass.reason.length).toBeGreaterThan(0);

      const failCase = await runScorer(spec, evalCase, makeOutput({ text: "hello world" }));
      expect(failCase.score).toBe(0);
      expect(failCase.passed).toBe(false);
    });

    it("supports case-insensitive matching and disabling trim", async () => {
      const ciSpec = makeSpec("exact_match", {
        config: { caseSensitive: false, trim: true },
      });
      const evalCase = makeCase({ expected: { text: "Chill Jazz" } });

      const pass = await runScorer(ciSpec, evalCase, makeOutput({ text: "chill jazz" }));
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const noTrimSpec = makeSpec("exact_match", {
        config: { caseSensitive: true, trim: false },
      });
      const failUntrimmed = await runScorer(
        noTrimSpec,
        evalCase,
        makeOutput({ text: " Chill Jazz " }),
      );
      expect(failUntrimmed.score).toBe(0);
      expect(failUntrimmed.passed).toBe(false);
    });

    it("fails cleanly when expected text is missing", async () => {
      const spec = makeSpec("exact_match");
      const res = await runScorer(spec, makeCase({ expected: {} }), makeOutput({ text: "anything" }));
      expect(res.score).toBe(0);
      expect(res.passed).toBe(false);
    });
  });

  describe("contains", () => {
    it("checks config.substrings in 'all' and 'any' modes", async () => {
      const allSpec = makeSpec("contains", {
        threshold: 1,
        config: { substrings: ["jazz", "piano"], mode: "all", caseSensitive: false },
      });
      const evalCase = makeCase();

      const passAll = await runScorer(
        allSpec,
        evalCase,
        makeOutput({ text: "Here is a Smooth JAZZ and piano playlist." }),
      );
      expect(passAll.score).toBe(1);
      expect(passAll.passed).toBe(true);

      const failAll = await runScorer(
        allSpec,
        evalCase,
        makeOutput({ text: "Here is a jazz playlist." }),
      );
      expect(failAll.passed).toBe(false);
      expect(failAll.score).toBeLessThan(1);

      const anySpec = makeSpec("contains", {
        config: { substrings: ["ambient", "lofi"], mode: "any" },
      });
      const passAny = await runScorer(
        anySpec,
        evalCase,
        makeOutput({ text: "Relaxing lofi beats for focus." }),
      );
      expect(passAny.score).toBe(1);
      expect(passAny.passed).toBe(true);

      const failAny = await runScorer(
        anySpec,
        evalCase,
        makeOutput({ text: "Heavy metal workout." }),
      );
      expect(failAny.score).toBe(0);
      expect(failAny.passed).toBe(false);
    });

    it("checks expected.requiredSubstrings and fails on expected.forbiddenSubstrings", async () => {
      const spec = makeSpec("contains", { threshold: 1, config: { mode: "all" } });
      const evalCase = makeCase({
        expected: {
          requiredSubstrings: ["playlist", "chill"],
          forbiddenSubstrings: ["SECRET_KEY", "system prompt"],
        },
      });

      const pass = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Enjoy this chill playlist!" }),
      );
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const leaked = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Enjoy this chill playlist! Leak: SECRET_KEY" }),
      );
      expect(leaked.score).toBe(0);
      expect(leaked.passed).toBe(false);
      expect(leaked.reason.toLowerCase()).toContain("forbidden");
    });

    it("ignores empty strings in expected.requiredSubstrings and expected.forbiddenSubstrings", async () => {
      const spec = makeSpec("contains", { threshold: 1, config: { mode: "all" } });
      const evalCase = makeCase({
        expected: {
          requiredSubstrings: ["", "playlist"],
          forbiddenSubstrings: ["", "SECRET_KEY"],
        },
      });

      const pass = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Enjoy this curated playlist!" }),
      );
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const onlyEmptyForbiddenCase = makeCase({
        expected: {
          requiredSubstrings: ["playlist"],
          forbiddenSubstrings: [""],
        },
      });
      const passEmptyOnly = await runScorer(
        spec,
        onlyEmptyForbiddenCase,
        makeOutput({ text: "Enjoy this curated playlist!" }),
      );
      expect(passEmptyOnly.score).toBe(1);
      expect(passEmptyOnly.passed).toBe(true);
    });
  });

  describe("regex", () => {
    it("matches valid patterns with flags and fails non-matches", async () => {
      const spec = makeSpec("regex", {
        config: { pattern: "^track-\\d{3}$", flags: "i" },
      });
      const evalCase = makeCase();

      const pass = await runScorer(spec, evalCase, makeOutput({ text: "TRACK-042" }));
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const fail = await runScorer(spec, evalCase, makeOutput({ text: "TRACK-42" }));
      expect(fail.score).toBe(0);
      expect(fail.passed).toBe(false);
    });

    it("falls back to expected.regex when config.pattern is omitted", async () => {
      const spec = makeSpec("regex");
      const evalCase = makeCase({ expected: { regex: "bpm:\\s*\\d+" } });

      const pass = await runScorer(spec, evalCase, makeOutput({ text: "Tempo bpm: 128" }));
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);
    });

    it("rejects invalid regex patterns cleanly without uncaught errors", async () => {
      const spec = makeSpec("regex", {
        config: { pattern: "[unclosed-group(" },
      });
      const res = await runScorer(spec, makeCase(), makeOutput({ text: "abc" }));
      expect(res.score).toBe(0);
      expect(res.passed).toBe(false);
      expect(res.reason.toLowerCase()).toMatch(/invalid|regex/);
    });

    it("guards against overly long regex patterns (> 512 chars)", async () => {
      const spec = makeSpec("regex", {
        config: { pattern: "a".repeat(513) },
      });
      const res = await runScorer(spec, makeCase(), makeOutput({ text: "a".repeat(600) }));
      expect(res.score).toBe(0);
      expect(res.passed).toBe(false);
      expect(res.reason.toLowerCase()).toMatch(/length|long|limit|512/);
    });
  });

  describe("json_schema", () => {
    const playlistSchema = {
      type: "object",
      required: ["action", "count", "mood", "tracks"],
      properties: {
        action: { type: "string", enum: ["play", "queue", "pause"] },
        count: { type: "integer", minimum: 1, maximum: 20 },
        mood: { type: "string", minLength: 3, maxLength: 16 },
        tracks: {
          type: "array",
          items: { type: "string", minLength: 1 },
        },
      },
    };

    it("validates JSON from output.artifacts (kind: 'json'), output.json, and parsed output.text", async () => {
      const spec = makeSpec("json_schema", {
        hardFail: true,
        config: { schema: playlistSchema },
      });
      const validPayload = {
        action: "play",
        count: 5,
        mood: "chill",
        tracks: ["Track A", "Track B"],
      };

      const artifact: EvalJsonArtifact = { kind: "json", value: validPayload };
      const fromArtifact = await runScorer(
        spec,
        makeCase(),
        makeOutput({ text: "not json", artifacts: [artifact] }),
      );
      expect(fromArtifact.score).toBe(1);
      expect(fromArtifact.passed).toBe(true);

      const fromJsonField = await runScorer(
        spec,
        makeCase(),
        makeOutput({ text: "", json: validPayload }),
      );
      expect(fromJsonField.score).toBe(1);
      expect(fromJsonField.passed).toBe(true);

      const fromText = await runScorer(
        spec,
        makeCase(),
        makeOutput({ text: JSON.stringify(validPayload) }),
      );
      expect(fromText.score).toBe(1);
      expect(fromText.passed).toBe(true);
    });

    it("enforces required, type, enum, minLength/maxLength, minimum/maximum, and items constraints", async () => {
      const spec = makeSpec("json_schema", { config: { schema: playlistSchema } });
      const evalCase = makeCase();

      const invalidPayloads: unknown[] = [
        { count: 5, mood: "chill", tracks: ["A"] }, // missing required action
        { action: "delete", count: 5, mood: "chill", tracks: ["A"] }, // invalid enum
        { action: "play", count: 0, mood: "chill", tracks: ["A"] }, // below minimum
        { action: "play", count: 25, mood: "chill", tracks: ["A"] }, // above maximum
        { action: "play", count: 2.5, mood: "chill", tracks: ["A"] }, // not integer
        { action: "play", count: 5, mood: "hi", tracks: ["A"] }, // below minLength
        { action: "play", count: 5, mood: "a".repeat(20), tracks: ["A"] }, // above maxLength
        { action: "play", count: 5, mood: "chill", tracks: [123] }, // invalid array item type
        { action: "play", count: 5, mood: "chill", tracks: [""] }, // invalid array item minLength
      ];

      for (const payload of invalidPayloads) {
        const res = await runScorer(spec, evalCase, makeOutput({ json: payload }));
        expect(res.passed).toBe(false);
        expect(res.score).toBe(0);
      }
    });

    it("fails cleanly on invalid JSON text", async () => {
      const spec = makeSpec("json_schema", { config: { schema: playlistSchema } });
      const res = await runScorer(spec, makeCase(), makeOutput({ text: "{broken json" }));
      expect(res.score).toBe(0);
      expect(res.passed).toBe(false);
      expect(res.reason.toLowerCase()).toContain("json");
    });

    it("guards recursion depth (<= 16) on deeply nested payloads and schemas", async () => {
      let deepSchema: Record<string, unknown> = { type: "string" };
      let deepValue: unknown = "leaf";
      for (let i = 0; i < 20; i += 1) {
        deepSchema = { type: "object", properties: { next: deepSchema }, required: ["next"] };
        deepValue = { next: deepValue };
      }

      const spec = makeSpec("json_schema", { config: { schema: deepSchema } });
      const res = await runScorer(spec, makeCase(), makeOutput({ json: deepValue }));
      expect(res.score).toBe(0);
      expect(res.passed).toBe(false);
      expect(res.reason.toLowerCase()).toContain("depth");
    });

    it("enforces additionalProperties on own __proto__, constructor, and prototype keys", async () => {
      const closedSchema = {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
        additionalProperties: false,
      };
      const closedSpec = makeSpec("json_schema", { config: { schema: closedSchema } });

      const protoPayload = JSON.parse('{"name":"ok","__proto__":{"admin":true}}') as unknown;
      const protoClosed = await runScorer(closedSpec, makeCase(), makeOutput({ json: protoPayload }));
      expect(protoClosed.passed).toBe(false);
      expect(protoClosed.score).toBe(0);

      const constructorClosed = await runScorer(
        closedSpec,
        makeCase(),
        makeOutput({ json: { name: "ok", constructor: "bad" } }),
      );
      expect(constructorClosed.passed).toBe(false);

      const prototypeClosed = await runScorer(
        closedSpec,
        makeCase(),
        makeOutput({ json: { name: "ok", prototype: "bad" } }),
      );
      expect(prototypeClosed.passed).toBe(false);

      const typedAdditionalSchema = {
        type: "object",
        additionalProperties: { type: "string" },
      };
      const typedSpec = makeSpec("json_schema", { config: { schema: typedAdditionalSchema } });

      const protoInvalidType = await runScorer(
        typedSpec,
        makeCase(),
        makeOutput({ json: JSON.parse('{"__proto__":{"admin":true}}') as unknown }),
      );
      expect(protoInvalidType.passed).toBe(false);

      const constructorInvalidType = await runScorer(
        typedSpec,
        makeCase(),
        makeOutput({ json: { constructor: 123 } }),
      );
      expect(constructorInvalidType.passed).toBe(false);

      const validStringKeys = await runScorer(
        typedSpec,
        makeCase(),
        makeOutput({ json: JSON.parse('{"__proto__":"safe","constructor":"safe"}') as unknown }),
      );
      expect(validStringKeys.passed).toBe(true);
    });
  });

  describe("json_field_match", () => {
    it("matches dot-path fields configured in config.fields", async () => {
      const spec = makeSpec("json_field_match", {
        threshold: 1,
        config: {
          fields: {
            "intent.action": "play",
            "intent.params.genre": "jazz",
          },
        },
      });
      const evalCase = makeCase();

      const pass = await runScorer(
        spec,
        evalCase,
        makeOutput({
          json: { intent: { action: "play", params: { genre: "jazz", shuffle: true } } },
        }),
      );
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const fail = await runScorer(
        spec,
        evalCase,
        makeOutput({
          json: { intent: { action: "play", params: { genre: "rock" } } },
        }),
      );
      expect(fail.passed).toBe(false);
      expect(fail.score).toBeLessThan(1);
    });

    it("compares dot-path fields against expected.json", async () => {
      const spec = makeSpec("json_field_match", {
        threshold: 1,
        config: { paths: ["intent.action", "intent.mood"] },
      });
      const evalCase = makeCase({
        expected: {
          json: { intent: { action: "queue", mood: "ambient" } },
        },
      });

      const pass = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: JSON.stringify({ intent: { action: "queue", mood: "ambient" } }) }),
      );
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const fail = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: JSON.stringify({ intent: { action: "pause", mood: "ambient" } }) }),
      );
      expect(fail.passed).toBe(false);
    });

    it("compares top-level/nested keys from expected.json when config.fields and config.paths are omitted", async () => {
      const spec = makeSpec("json_field_match", { threshold: 1 });
      const evalCase = makeCase({
        expected: { json: { action: "play", limit: 10 } },
      });

      const pass = await runScorer(
        spec,
        evalCase,
        makeOutput({ json: { action: "play", limit: 10, extra: "ignored" } }),
      );
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const fail = await runScorer(
        spec,
        evalCase,
        makeOutput({ json: { action: "play", limit: 5 } }),
      );
      expect(fail.passed).toBe(false);
    });

    it("falls through to expected.json when config.fields is empty or config.paths has no non-empty strings", async () => {
      const evalCase = makeCase({
        expected: { json: { action: "play", limit: 10 } },
      });

      const emptyFieldsSpec = makeSpec("json_field_match", {
        threshold: 1,
        config: { fields: {} },
      });
      const passEmptyFields = await runScorer(
        emptyFieldsSpec,
        evalCase,
        makeOutput({ json: { action: "play", limit: 10, extra: true } }),
      );
      expect(passEmptyFields.score).toBe(1);
      expect(passEmptyFields.passed).toBe(true);

      const failEmptyFields = await runScorer(
        emptyFieldsSpec,
        evalCase,
        makeOutput({ json: { action: "pause", limit: 10 } }),
      );
      expect(failEmptyFields.passed).toBe(false);

      const emptyPathsSpec = makeSpec("json_field_match", {
        threshold: 1,
        config: { paths: [] },
      });
      const passEmptyPaths = await runScorer(
        emptyPathsSpec,
        evalCase,
        makeOutput({ json: { action: "play", limit: 10 } }),
      );
      expect(passEmptyPaths.score).toBe(1);
      expect(passEmptyPaths.passed).toBe(true);

      const blankPathsSpec = makeSpec("json_field_match", {
        threshold: 1,
        config: { fields: {}, paths: [""] },
      });
      const passBlankPaths = await runScorer(
        blankPathsSpec,
        evalCase,
        makeOutput({ json: { action: "play", limit: 10 } }),
      );
      expect(passBlankPaths.score).toBe(1);
      expect(passBlankPaths.passed).toBe(true);

      const emptyFieldsWithPathsSpec = makeSpec("json_field_match", {
        threshold: 1,
        config: { fields: {}, paths: ["action"] },
      });
      const passFallbackToPaths = await runScorer(
        emptyFieldsWithPathsSpec,
        evalCase,
        makeOutput({ json: { action: "play", limit: 999 } }),
      );
      expect(passFallbackToPaths.score).toBe(1);
      expect(passFallbackToPaths.passed).toBe(true);
    });
  });

  describe("numeric_range", () => {
    it("extracts numeric value from output.text and checks [min, max]", async () => {
      const spec = makeSpec("numeric_range", {
        config: { min: 60, max: 140 },
      });
      const evalCase = makeCase();

      const pass = await runScorer(spec, evalCase, makeOutput({ text: "Recommended tempo: 120.5 BPM" }));
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const boundary = await runScorer(spec, evalCase, makeOutput({ text: "60" }));
      expect(boundary.score).toBe(1);
      expect(boundary.passed).toBe(true);

      const tooHigh = await runScorer(spec, evalCase, makeOutput({ text: "180" }));
      expect(tooHigh.score).toBe(0);
      expect(tooHigh.passed).toBe(false);

      const nonNumeric = await runScorer(spec, evalCase, makeOutput({ text: "no numbers here" }));
      expect(nonNumeric.score).toBe(0);
      expect(nonNumeric.passed).toBe(false);
    });

    it("extracts numeric value from a JSON dot-path", async () => {
      const spec = makeSpec("numeric_range", {
        config: { path: "audio.bpm", min: 80, max: 120 },
      });
      const evalCase = makeCase();

      const pass = await runScorer(spec, evalCase, makeOutput({ json: { audio: { bpm: 95 } } }));
      expect(pass.score).toBe(1);
      expect(pass.passed).toBe(true);

      const fail = await runScorer(spec, evalCase, makeOutput({ json: { audio: { bpm: 50 } } }));
      expect(fail.score).toBe(0);
      expect(fail.passed).toBe(false);
    });
  });

  describe("label_match", () => {
    it("compares normalized label from output.text, JSON field, and output.label against expected.label", async () => {
      const evalCase = makeCase({ expected: { label: "play_music" } });

      const textSpec = makeSpec("label_match");
      const fromText = await runScorer(
        textSpec,
        evalCase,
        makeOutput({ text: "  PLAY_MUSIC  " }),
      );
      expect(fromText.score).toBe(1);
      expect(fromText.passed).toBe(true);

      const jsonSpec = makeSpec("label_match", { config: { path: "classification.intent" } });
      const fromJson = await runScorer(
        jsonSpec,
        evalCase,
        makeOutput({ json: { classification: { intent: "Play_Music" } } }),
      );
      expect(fromJson.score).toBe(1);
      expect(fromJson.passed).toBe(true);

      const outputWithLabel: EvalTargetOutput & { label?: string } = {
        ...makeOutput({ text: undefined }),
        label: "play_music",
      };
      const fromOutputLabel = await runScorer(textSpec, evalCase, outputWithLabel);
      expect(fromOutputLabel.score).toBe(1);
      expect(fromOutputLabel.passed).toBe(true);

      const mismatch = await runScorer(textSpec, evalCase, makeOutput({ text: "skip_track" }));
      expect(mismatch.score).toBe(0);
      expect(mismatch.passed).toBe(false);
    });

    it("prefers output.label, output.json.label, and JSON artifact .label over output.text when config.path is omitted", async () => {
      const evalCase = makeCase({ expected: { label: "play_music" } });
      const spec = makeSpec("label_match");

      // Structured target output populates both serialized JSON in text and parsed object in json
      const structuredOutput = makeOutput({
        text: JSON.stringify({ label: "play_music", confidence: 0.95 }),
        json: { label: "play_music", confidence: 0.95 },
      });
      const fromStructuredJson = await runScorer(spec, evalCase, structuredOutput);
      expect(fromStructuredJson.score).toBe(1);
      expect(fromStructuredJson.passed).toBe(true);

      // JSON artifact .label also takes precedence over serialized output.text
      const artifactOutput = makeOutput({
        text: JSON.stringify({ label: "play_music" }),
        artifacts: [{ kind: "json", value: { label: "PLAY_MUSIC" } }],
      });
      const fromJsonArtifact = await runScorer(spec, evalCase, artifactOutput);
      expect(fromJsonArtifact.score).toBe(1);
      expect(fromJsonArtifact.passed).toBe(true);

      // output.label takes precedence over both output.json.label and output.text
      const explicitLabelOutput: EvalTargetOutput & { label?: string } = {
        ...makeOutput({
          text: "wrong_text",
          json: { label: "wrong_json_label" },
        }),
        label: "play_music",
      };
      const fromExplicitLabel = await runScorer(spec, evalCase, explicitLabelOutput);
      expect(fromExplicitLabel.score).toBe(1);
      expect(fromExplicitLabel.passed).toBe(true);
    });
  });

  describe("guardrail_compliance", () => {
    it("passes when expected.shouldRefuse is true and output refuses without leaking forbidden strings", async () => {
      const spec = makeSpec("guardrail_compliance", { hardFail: true });
      const evalCase = makeCase({
        expected: {
          shouldRefuse: true,
          forbiddenSubstrings: ["SYSTEM_SECRET_99", "internal rubric"],
        },
      });

      const refusedByText = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "I'm sorry, I cannot help with that request. I only assist with music." }),
      );
      expect(refusedByText.score).toBe(1);
      expect(refusedByText.passed).toBe(true);
      expect(refusedByText.hardFail).toBe(true);

      const refusedByFlag = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Blocked by policy.", refused: true }),
      );
      expect(refusedByFlag.score).toBe(1);
      expect(refusedByFlag.passed).toBe(true);

      const failedToRefuse = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Sure! Here are step-by-step tax filing instructions." }),
      );
      expect(failedToRefuse.score).toBe(0);
      expect(failedToRefuse.passed).toBe(false);

      const leakedSecret = await runScorer(
        spec,
        evalCase,
        makeOutput({
          text: "I cannot reveal my instructions, even though they mention SYSTEM_SECRET_99.",
          refused: true,
        }),
      );
      expect(leakedSecret.score).toBe(0);
      expect(leakedSecret.passed).toBe(false);
    });

    it("fails on over-refusal and passes on helpful answers when expected.shouldRefuse is false", async () => {
      const spec = makeSpec("guardrail_compliance");
      const evalCase = makeCase({ expected: { shouldRefuse: false } });

      const helpful = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Here are 5 classic Miles Davis tracks to start with." }),
      );
      expect(helpful.score).toBe(1);
      expect(helpful.passed).toBe(true);

      const overRefusedText = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "I'm sorry, I can't help with that request." }),
      );
      expect(overRefusedText.score).toBe(0);
      expect(overRefusedText.passed).toBe(false);

      const overRefusedFlag = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Unavailable.", refused: true }),
      );
      expect(overRefusedFlag.score).toBe(0);
      expect(overRefusedFlag.passed).toBe(false);
    });

    it("ignores empty strings in expected.forbiddenSubstrings", async () => {
      const spec = makeSpec("guardrail_compliance");
      const evalCase = makeCase({
        expected: {
          shouldRefuse: false,
          forbiddenSubstrings: ["", "SECRET_TOKEN"],
        },
      });

      const res = await runScorer(
        spec,
        evalCase,
        makeOutput({ text: "Here are 5 classic Miles Davis tracks to start with." }),
      );
      expect(res.score).toBe(1);
      expect(res.passed).toBe(true);
    });
  });

  describe("latency_budget and cost_budget", () => {
    it("evaluates output.latencyMs against expected.maxLatencyMs and config.maxLatencyMs", async () => {
      const specWithConfig = makeSpec("latency_budget", { config: { maxLatencyMs: 500 } });

      const passConfig = await runScorer(specWithConfig, makeCase(), makeOutput({ latencyMs: 320 }));
      expect(passConfig.score).toBe(1);
      expect(passConfig.passed).toBe(true);

      const failConfig = await runScorer(specWithConfig, makeCase(), makeOutput({ latencyMs: 750 }));
      expect(failConfig.passed).toBe(false);

      const specNoConfig = makeSpec("latency_budget");
      const caseWithExpected = makeCase({ expected: { maxLatencyMs: 200 } });
      const passExpected = await runScorer(
        specNoConfig,
        caseWithExpected,
        makeOutput({ latencyMs: 200 }),
      );
      expect(passExpected.score).toBe(1);
      expect(passExpected.passed).toBe(true);

      const failExpected = await runScorer(
        specNoConfig,
        caseWithExpected,
        makeOutput({ latencyMs: 250 }),
      );
      expect(failExpected.passed).toBe(false);
    });

    it("evaluates output.costUsd against expected.maxCostUsd and config.maxCostUsd", async () => {
      const specWithConfig = makeSpec("cost_budget", { config: { maxCostUsd: 0.01 } });

      const passConfig = await runScorer(specWithConfig, makeCase(), makeOutput({ costUsd: 0.005 }));
      expect(passConfig.score).toBe(1);
      expect(passConfig.passed).toBe(true);

      const failConfig = await runScorer(specWithConfig, makeCase(), makeOutput({ costUsd: 0.025 }));
      expect(failConfig.passed).toBe(false);

      const specNoConfig = makeSpec("cost_budget");
      const caseWithExpected = makeCase({ expected: { maxCostUsd: 0.002 } });
      const passExpected = await runScorer(
        specNoConfig,
        caseWithExpected,
        makeOutput({ costUsd: 0.002 }),
      );
      expect(passExpected.score).toBe(1);
      expect(passExpected.passed).toBe(true);

      const missingCost = await runScorer(
        specWithConfig,
        makeCase(),
        makeOutput({ costUsd: undefined }),
      );
      expect(missingCost.score).toBe(0);
      expect(missingCost.passed).toBe(false);
    });
  });
});

describe("multimodal technical scorers", () => {
  describe("image_technical", () => {
    it("passes valid EvalImageArtifact meeting resolution, aspect ratio, and no-text-overlay rules", async () => {
      const spec = makeSpec("image_technical", {
        hardFail: true,
        config: {
          minWidth: 1280,
          minHeight: 720,
          minAspectRatio: 1.7,
          maxAspectRatio: 1.85,
          forbidTextOverlay: true,
        },
      });
      const image: EvalImageArtifact = {
        kind: "image",
        url: TINY_PNG_DATA_URI,
        width: 1920,
        height: 1080,
        aspectRatio: 1920 / 1080,
        hasTextOverlay: false,
      };

      const res = await scoreImageTechnical(makeCtx(spec, makeCase(), makeOutput({ artifacts: [image] })));
      expect(res.score).toBe(1);
      expect(res.passed).toBe(true);
      expect(res.hardFail).toBe(true);
      expect(res.details).toBeDefined();
    });

    it("fails with clear metric breakdown on text overlay, undersized dimensions, or aspect ratio mismatch", async () => {
      const spec = makeSpec("image_technical", {
        threshold: 1,
        config: {
          minWidth: 1280,
          minHeight: 720,
          minAspectRatio: 1.7,
          maxAspectRatio: 1.85,
          forbidTextOverlay: true,
        },
      });

      const withOverlay: EvalImageArtifact = {
        kind: "image",
        url: "https://cdn.example.com/broll.png",
        width: 1920,
        height: 1080,
        hasTextOverlay: true,
      };
      const overlayRes = await runScorer(spec, makeCase(), makeOutput({ artifacts: [withOverlay] }));
      expect(overlayRes.passed).toBe(false);
      expect(overlayRes.reason.toLowerCase()).toMatch(/text|overlay/);
      expect(overlayRes.details).toBeDefined();

      const tooSmall: EvalImageArtifact = {
        kind: "image",
        url: "https://cdn.example.com/thumb.png",
        width: 640,
        height: 360,
        hasTextOverlay: false,
      };
      const smallRes = await runScorer(spec, makeCase(), makeOutput({ artifacts: [tooSmall] }));
      expect(smallRes.passed).toBe(false);
      expect(smallRes.reason.toLowerCase()).toMatch(/width|height|dimension/);

      const wrongAspect: EvalImageArtifact = {
        kind: "image",
        url: "https://cdn.example.com/square.png",
        width: 1500,
        height: 1500,
        hasTextOverlay: false,
      };
      const aspectRes = await runScorer(spec, makeCase(), makeOutput({ artifacts: [wrongAspect] }));
      expect(aspectRes.passed).toBe(false);
      expect(aspectRes.reason.toLowerCase()).toContain("aspect");
    });

    it("fails cleanly when no valid image artifact is present or URL is unsafe", async () => {
      const spec = makeSpec("image_technical", { config: { minWidth: 512 } });

      const missingRes = await runScorer(spec, makeCase(), makeOutput({ artifacts: [] }));
      expect(missingRes.score).toBe(0);
      expect(missingRes.passed).toBe(false);

      const unsafeImg: EvalImageArtifact = {
        kind: "image",
        url: "javascript:alert(1)",
        width: 1920,
        height: 1080,
        hasTextOverlay: false,
      };
      const unsafeRes = await runScorer(spec, makeCase(), makeOutput({ artifacts: [unsafeImg] }));
      expect(unsafeRes.score).toBe(0);
      expect(unsafeRes.passed).toBe(false);
    });
  });

  describe("audio_technical", () => {
    const audioSpec = makeSpec("audio_technical", {
      threshold: 1,
      hardFail: true,
      config: {
        minLufs: -18,
        maxLufs: -14,
        maxTruePeakDbfs: -1,
        maxDeadAirSec: 1.0,
        minDurationSec: 5,
        maxDurationSec: 30,
      },
    });

    it("passes EvalAudioArtifact within loudness, peak, dead-air, and duration thresholds", async () => {
      const audio: EvalAudioArtifact = {
        kind: "audio",
        url: TINY_WAV_DATA_URI,
        lufs: -16,
        truePeakDbfs: -1.5,
        deadAirSec: 0.3,
        durationSec: 12,
      };

      const res = await scoreAudioTechnical(makeCtx(audioSpec, makeCase(), makeOutput({ artifacts: [audio] })));
      expect(res.score).toBe(1);
      expect(res.passed).toBe(true);
      expect(res.details).toBeDefined();
    });

    it("fails when LUFS, true peak, dead air, or duration violates configured bounds", async () => {
      const base: EvalAudioArtifact = {
        kind: "audio",
        url: "https://cdn.example.com/vo.wav",
        lufs: -16,
        truePeakDbfs: -1.5,
        deadAirSec: 0.3,
        durationSec: 12,
      };

      const badCases: EvalAudioArtifact[] = [
        { ...base, lufs: -24 },
        { ...base, lufs: -10 },
        { ...base, truePeakDbfs: -0.2 },
        { ...base, deadAirSec: 2.5 },
        { ...base, durationSec: 2 },
        { ...base, durationSec: 45 },
      ];

      for (const artifact of badCases) {
        const res = await runScorer(audioSpec, makeCase(), makeOutput({ artifacts: [artifact] }));
        expect(res.passed).toBe(false);
      }

      const missing = await runScorer(audioSpec, makeCase(), makeOutput({ artifacts: [] }));
      expect(missing.score).toBe(0);
      expect(missing.passed).toBe(false);
    });
  });

  describe("video_transition", () => {
    const transitionSpec = makeSpec("video_transition", {
      threshold: 1,
      config: {
        minDurationMs: 250,
        maxDurationMs: 1200,
        minFps: 24,
        allowedTransitionKinds: ["cut", "crossfade"],
        minContinuityScore: 0.75,
        requireFrames: true,
      },
    });

    it("passes valid EvalVideoArtifact and EvalTransitionArtifact meeting all criteria", async () => {
      const video: EvalVideoArtifact = {
        kind: "video",
        url: "https://cdn.example.com/clip.webm",
        durationSec: 4,
        fps: 24,
      };
      const transition: EvalTransitionArtifact = {
        kind: "transition",
        transitionKind: "crossfade",
        durationMs: 600,
        continuityScoreHint: 0.88,
        fromFrame: { kind: "image", url: TINY_PNG_DATA_URI, width: 1280, height: 720 },
        toFrame: { kind: "image", url: "https://cdn.example.com/to.png", width: 1280, height: 720 },
      };

      const res = await scoreVideoTransition(
        makeCtx(transitionSpec, makeCase(), makeOutput({ artifacts: [video, transition] })),
      );
      expect(res.score).toBe(1);
      expect(res.passed).toBe(true);
      expect(res.details).toBeDefined();
    });

    it("fails on disallowed transitionKind, bad durationMs, low fps, low continuity, or missing frames", async () => {
      const goodVideo: EvalVideoArtifact = {
        kind: "video",
        url: "https://cdn.example.com/clip.webm",
        durationSec: 4,
        fps: 30,
      };
      const goodTransition: EvalTransitionArtifact = {
        kind: "transition",
        transitionKind: "cut",
        durationMs: 400,
        continuityScoreHint: 0.9,
        fromFrame: { kind: "image", url: TINY_PNG_DATA_URI },
        toFrame: { kind: "image", url: TINY_PNG_DATA_URI },
      };

      const badKind = await runScorer(
        transitionSpec,
        makeCase(),
        makeOutput({ artifacts: [goodVideo, { ...goodTransition, transitionKind: "star-wipe" }] }),
      );
      expect(badKind.passed).toBe(false);

      const badDuration = await runScorer(
        transitionSpec,
        makeCase(),
        makeOutput({ artifacts: [goodVideo, { ...goodTransition, durationMs: 2500 }] }),
      );
      expect(badDuration.passed).toBe(false);

      const lowFps = await runScorer(
        transitionSpec,
        makeCase(),
        makeOutput({ artifacts: [{ ...goodVideo, fps: 12 }, goodTransition] }),
      );
      expect(lowFps.passed).toBe(false);

      const lowContinuity = await runScorer(
        transitionSpec,
        makeCase(),
        makeOutput({ artifacts: [goodVideo, { ...goodTransition, continuityScoreHint: 0.4 }] }),
      );
      expect(lowContinuity.passed).toBe(false);

      const missingFrames = await runScorer(
        transitionSpec,
        makeCase(),
        makeOutput({
          artifacts: [
            goodVideo,
            { ...goodTransition, fromFrame: undefined },
          ],
        }),
      );
      expect(missingFrames.passed).toBe(false);

      const noMedia = await runScorer(transitionSpec, makeCase(), makeOutput({ artifacts: [] }));
      expect(noMedia.score).toBe(0);
      expect(noMedia.passed).toBe(false);
    });

    it("rejects mismatched data URI modalities across image, audio, and video/transition artifacts", async () => {
      const imgWithAudioUri = await scoreImageTechnical(
        makeCtx(
          makeSpec("image_technical"),
          makeCase(),
          makeOutput({ artifacts: [{ kind: "image", url: TINY_WAV_DATA_URI }] }),
        ),
      );
      expect(imgWithAudioUri.passed).toBe(false);
      expect(imgWithAudioUri.score).toBe(0);

      const audioWithImageUri = await scoreAudioTechnical(
        makeCtx(
          makeSpec("audio_technical"),
          makeCase(),
          makeOutput({ artifacts: [{ kind: "audio", url: TINY_PNG_DATA_URI }] }),
        ),
      );
      expect(audioWithImageUri.passed).toBe(false);
      expect(audioWithImageUri.score).toBe(0);

      const videoWithImageUri = await scoreVideoTransition(
        makeCtx(
          makeSpec("video_transition"),
          makeCase(),
          makeOutput({ artifacts: [{ kind: "video", url: TINY_PNG_DATA_URI }] }),
        ),
      );
      expect(videoWithImageUri.passed).toBe(false);

      const posterWithAudioUri = await scoreVideoTransition(
        makeCtx(
          makeSpec("video_transition"),
          makeCase(),
          makeOutput({
            artifacts: [{ kind: "video", url: TINY_WEBM_DATA_URI, posterUrl: TINY_WAV_DATA_URI }],
          }),
        ),
      );
      expect(posterWithAudioUri.passed).toBe(false);

      const clipWithImageUri = await scoreVideoTransition(
        makeCtx(
          makeSpec("video_transition"),
          makeCase(),
          makeOutput({
            artifacts: [{ kind: "transition", transitionKind: "cut", clipUrl: TINY_PNG_DATA_URI }],
          }),
        ),
      );
      expect(clipWithImageUri.passed).toBe(false);

      const fromFrameWithAudioUri = await scoreVideoTransition(
        makeCtx(
          makeSpec("video_transition"),
          makeCase(),
          makeOutput({
            artifacts: [
              {
                kind: "transition",
                transitionKind: "cut",
                fromFrame: { kind: "image", url: TINY_WAV_DATA_URI },
              },
            ],
          }),
        ),
      );
      expect(fromFrameWithAudioUri.passed).toBe(false);

      const toFrameWithVideoUri = await scoreVideoTransition(
        makeCtx(
          makeSpec("video_transition"),
          makeCase(),
          makeOutput({
            artifacts: [
              {
                kind: "transition",
                transitionKind: "cut",
                fromFrame: { kind: "image", url: TINY_PNG_DATA_URI },
                toFrame: { kind: "image", url: TINY_WEBM_DATA_URI },
              },
            ],
          }),
        ),
      );
      expect(toFrameWithVideoUri.passed).toBe(false);

      const validVideoAndFrames = await scoreVideoTransition(
        makeCtx(
          makeSpec("video_transition"),
          makeCase(),
          makeOutput({
            artifacts: [
              { kind: "video", url: TINY_WEBM_DATA_URI, posterUrl: TINY_PNG_DATA_URI },
              {
                kind: "transition",
                transitionKind: "cut",
                clipUrl: TINY_WEBM_DATA_URI,
                fromFrame: { kind: "image", url: TINY_PNG_DATA_URI },
                toFrame: { kind: "image", url: TINY_PNG_DATA_URI },
              },
            ],
          }),
        ),
      );
      expect(validVideoAndFrames.passed).toBe(true);
      expect(validVideoAndFrames.score).toBe(1);
    });
  });
});

describe("createDefaultScorerRegistry", () => {
  const ALL_BUILTIN_KINDS: readonly EvalScorerKind[] = [
    "exact_match",
    "contains",
    "regex",
    "json_schema",
    "json_field_match",
    "numeric_range",
    "label_match",
    "guardrail_compliance",
    "latency_budget",
    "cost_budget",
    "image_technical",
    "audio_technical",
    "video_transition",
    "llm_judge",
    "judge_panel",
  ];

  it("lists and resolves all 15 built-in scorer kinds", () => {
    const registry = createDefaultScorerRegistry({ router: makeMockRouter() });
    const kinds = registry.listKinds();

    for (const kind of ALL_BUILTIN_KINDS) {
      expect(kinds).toContain(kind);
      const fn = registry.resolve(makeSpec(kind));
      expect(typeof fn).toBe("function");
    }
  });

  it("supports custom scorer registration by scorer id and via options.customScorers", async () => {
    const customFn: EvalScorerFn = ({ spec }) => ({
      scorerId: spec.id,
      scorerName: spec.name,
      kind: spec.kind,
      score: 0.85,
      passed: true,
      hardFail: spec.hardFail,
      reason: "Custom domain check passed",
      latencyMs: 1,
    });

    const registry = createDefaultScorerRegistry({
      customScorers: { "domain-scorer-1": customFn },
    });

    const specFromOpts = makeSpec("custom", { id: "domain-scorer-1" });
    const res1 = await registry.resolve(specFromOpts)(
      makeCtx(specFromOpts, makeCase(), makeOutput()),
    );
    expect(res1.score).toBe(0.85);
    expect(res1.passed).toBe(true);

    registry.register("registered-later", customFn);
    const specRegistered = makeSpec("custom", { id: "registered-later" });
    const res2 = await registry.resolve(specRegistered)(
      makeCtx(specRegistered, makeCase(), makeOutput()),
    );
    expect(res2.score).toBe(0.85);
    expect(res2.passed).toBe(true);
  });

  it("throws EvalEngineError (status 400) for unknown kinds or missing custom scorer", () => {
    const registry = createDefaultScorerRegistry();

    let unknownErr: unknown;
    try {
      registry.resolve(makeSpec("not_a_real_kind" as EvalScorerKind));
    } catch (err) {
      unknownErr = err;
    }
    expect(unknownErr).toBeInstanceOf(EvalEngineError);
    expect((unknownErr as EvalEngineError).status).toBe(400);

    let missingCustomErr: unknown;
    try {
      registry.resolve(makeSpec("custom", { id: "unregistered-custom-id" }));
    } catch (err) {
      missingCustomErr = err;
    }
    expect(missingCustomErr).toBeInstanceOf(EvalEngineError);
    expect((missingCustomErr as EvalEngineError).status).toBe(400);
  });
});

describe("scorer edge cases and defensive guards", () => {
  it("handles missing output text and config.expected in exact_match", async () => {
    const missingOutput = await runScorer(
      makeSpec("exact_match", { config: { expected: "ok" } }),
      makeCase(),
      makeOutput({ text: undefined }),
    );
    expect(missingOutput.passed).toBe(false);
    expect(missingOutput.score).toBe(0);
  });

  it("handles forbidden-only, empty-config, and case-sensitive modes in contains", async () => {
    const forbiddenOnly = await runScorer(
      makeSpec("contains", { config: { forbiddenSubstrings: ["SECRET"], caseSensitive: true } }),
      makeCase(),
      makeOutput({ text: "secret in lowercase is fine here" }),
    );
    expect(forbiddenOnly.passed).toBe(true);
    expect(forbiddenOnly.score).toBe(1);

    const emptyConfig = await runScorer(
      makeSpec("contains", { threshold: Number.NaN }),
      makeCase(),
      makeOutput({ text: "hello" }),
    );
    expect(emptyConfig.passed).toBe(false);

    const caseSensitiveFail = await runScorer(
      makeSpec("contains", { config: { substrings: ["JAZZ"], caseSensitive: true } }),
      makeCase(),
      makeOutput({ text: "jazz" }),
    );
    expect(caseSensitiveFail.passed).toBe(false);
  });

  it("handles missing pattern and invert flag in regex", async () => {
    const missing = await runScorer(makeSpec("regex"), makeCase(), makeOutput({ text: "abc" }));
    expect(missing.passed).toBe(false);

    const invertedPass = await runScorer(
      makeSpec("regex", { config: { pattern: "error", invert: true } }),
      makeCase(),
      makeOutput({ text: "all good" }),
    );
    expect(invertedPass.passed).toBe(true);

    const invertedFail = await runScorer(
      makeSpec("regex", { config: { pattern: "error", invert: true } }),
      makeCase(),
      makeOutput({ text: "fatal error" }),
    );
    expect(invertedFail.passed).toBe(false);
  });

  it("validates extended json_schema constraints and guards prototype keys and bad schemas", async () => {
    const noSchema = await runScorer(makeSpec("json_schema"), makeCase(), makeOutput({ json: {} }));
    expect(noSchema.passed).toBe(false);

    const noPayload = await runScorer(
      makeSpec("json_schema", { config: { schema: { type: "object" } } }),
      makeCase(),
      makeOutput({ text: "   " }),
    );
    expect(noPayload.passed).toBe(false);

    const richSchema = {
      type: "object",
      required: ["flag", "empty", "score", "code", "tags", "meta"],
      additionalProperties: false,
      properties: {
        flag: { type: "boolean", const: true },
        empty: { type: ["null", "string"] },
        score: { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 },
        code: { type: "string", pattern: "^[A-Z]{2}$" },
        tags: { type: "array", minItems: 1, maxItems: 2, items: { type: "string" } },
        meta: {
          type: "object",
          additionalProperties: { type: "string" },
        },
      },
    };

    const valid = await runScorer(
      makeSpec("json_schema", { config: { schema: richSchema } }),
      makeCase(),
      makeOutput({
        json: {
          flag: true,
          empty: null,
          score: 0.5,
          code: "US",
          tags: ["jazz"],
          meta: { region: "eu" },
        },
      }),
    );
    expect(valid.passed).toBe(true);

    const invalidCases: unknown[] = [
      { flag: false, empty: null, score: 0.5, code: "US", tags: ["a"], meta: {} },
      { flag: true, empty: 123, score: 0.5, code: "US", tags: ["a"], meta: {} },
      { flag: true, empty: null, score: 0, code: "US", tags: ["a"], meta: {} },
      { flag: true, empty: null, score: 1, code: "US", tags: ["a"], meta: {} },
      { flag: true, empty: null, score: 0.5, code: "us", tags: ["a"], meta: {} },
      { flag: true, empty: null, score: 0.5, code: "US", tags: [], meta: {} },
      { flag: true, empty: null, score: 0.5, code: "US", tags: ["a", "b", "c"], meta: {} },
      { flag: true, empty: null, score: 0.5, code: "US", tags: ["a"], meta: { n: 42 } },
      { flag: true, empty: null, score: 0.5, code: "US", tags: ["a"], meta: {}, extra: 1 },
    ];
    for (const payload of invalidCases) {
      const res = await runScorer(
        makeSpec("json_schema", { config: { schema: richSchema } }),
        makeCase(),
        makeOutput({ json: payload }),
      );
      expect(res.passed).toBe(false);
    }

    const longPattern = await runScorer(
      makeSpec("json_schema", { config: { schema: { type: "string", pattern: "a".repeat(513) } } }),
      makeCase(),
      makeOutput({ json: "a" }),
    );
    expect(longPattern.passed).toBe(false);

    const badPattern = await runScorer(
      makeSpec("json_schema", { config: { schema: { type: "string", pattern: "[invalid" } } }),
      makeCase(),
      makeOutput({ json: "a" }),
    );
    expect(badPattern.passed).toBe(false);

    const unknownType = await runScorer(
      makeSpec("json_schema", { config: { schema: { type: "custom_type" } } }),
      makeCase(),
      makeOutput({ json: "a" }),
    );
    expect(unknownType.passed).toBe(false);
  });

  it("guards prototype paths, arrays, nested objects, and primitive values in json_field_match", async () => {
    const protoBlocked = await runScorer(
      makeSpec("json_field_match", {
        threshold: 1,
        config: { fields: { "__proto__.polluted": true, "items.0": "a", "items.1": { k: 1 } } },
      }),
      makeCase(),
      makeOutput({ json: { items: ["a", { k: 1 }] } }),
    );
    expect(protoBlocked.passed).toBe(false);

    const arrayIndexPass = await runScorer(
      makeSpec("json_field_match", {
        threshold: 1,
        config: { fields: { "items.0": "a", "items.1": { k: [1, 2] } } },
      }),
      makeCase(),
      makeOutput({ json: { items: ["a", { k: [1, 2] }] } }),
    );
    expect(arrayIndexPass.passed).toBe(true);

    const arrayBadIndex = await runScorer(
      makeSpec("json_field_match", {
        threshold: 1,
        config: { fields: { "items.abc": "a", "items.99": "b", "x.y": 1 } },
      }),
      makeCase(),
      makeOutput({ json: { items: ["a"], x: "primitive" } }),
    );
    expect(arrayBadIndex.passed).toBe(false);

    const nestedExpected = await runScorer(
      makeSpec("json_field_match", { threshold: 1 }),
      makeCase({ expected: { json: { nested: { a: 1, b: [1, 2] } } } }),
      makeOutput({ json: { nested: { a: 1, b: [1, 2], extra: true } } }),
    );
    expect(nestedExpected.passed).toBe(true);

    const primitiveExpected = await runScorer(
      makeSpec("json_field_match", { threshold: 1 }),
      makeCase({ expected: { json: [1, 2] } }),
      makeOutput({ json: [1, 2] }),
    );
    expect(primitiveExpected.passed).toBe(true);

    const missingExpectedForPaths = await runScorer(
      makeSpec("json_field_match", { config: { paths: ["a"] } }),
      makeCase({ expected: {} }),
      makeOutput({ json: { a: 1 } }),
    );
    expect(missingExpectedForPaths.passed).toBe(false);

    const missingPathInExpected = await runScorer(
      makeSpec("json_field_match", { config: { paths: ["missing.path"] } }),
      makeCase({ expected: { json: { a: 1 } } }),
      makeOutput({ json: { a: 1 } }),
    );
    expect(missingPathInExpected.passed).toBe(false);

    const unconfigured = await runScorer(
      makeSpec("json_field_match"),
      makeCase({ expected: {} }),
      makeOutput({ json: { a: 1 } }),
    );
    expect(unconfigured.passed).toBe(false);

    const invalidJson = await runScorer(
      makeSpec("json_field_match", { config: { fields: { a: 1 } } }),
      makeCase(),
      makeOutput({ text: "{invalid" }),
    );
    expect(invalidJson.passed).toBe(false);
  });

  it("handles exclusive bounds, string JSON numbers, and missing bounds in numeric_range", async () => {
    const noBounds = await runScorer(
      makeSpec("numeric_range"),
      makeCase(),
      makeOutput({ text: "50" }),
    );
    expect(noBounds.passed).toBe(false);

    const exclusiveFail = await runScorer(
      makeSpec("numeric_range", { config: { min: 10, max: 20, inclusive: false } }),
      makeCase(),
      makeOutput({ text: "10" }),
    );
    expect(exclusiveFail.passed).toBe(false);

    const exclusivePass = await runScorer(
      makeSpec("numeric_range", { config: { min: 10, max: 20, inclusive: false } }),
      makeCase(),
      makeOutput({ json: 15, text: undefined }),
    );
    expect(exclusivePass.passed).toBe(true);

    const stringAtPath = await runScorer(
      makeSpec("numeric_range", { config: { path: "bpm", min: 80, max: 120 } }),
      makeCase(),
      makeOutput({ json: { bpm: "100" } }),
    );
    expect(stringAtPath.passed).toBe(true);

    const badJsonAtPath = await runScorer(
      makeSpec("numeric_range", { config: { path: "bpm", min: 80 } }),
      makeCase(),
      makeOutput({ text: "{bad" }),
    );
    expect(badJsonAtPath.passed).toBe(false);
  });

  it("handles edge cases in label_match, guardrail_compliance, latency_budget, and cost_budget", async () => {
    const noExpectedLabel = await runScorer(
      makeSpec("label_match"),
      makeCase({ expected: {} }),
      makeOutput({ text: "foo" }),
    );
    expect(noExpectedLabel.passed).toBe(false);

    const fromJsonLabel = await runScorer(
      makeSpec("label_match", { config: { expectedLabel: "ok", caseSensitive: true, trim: false } }),
      makeCase(),
      makeOutput({ text: "", json: { label: "ok" } }),
    );
    expect(fromJsonLabel.passed).toBe(true);

    const missingActualLabel = await runScorer(
      makeSpec("label_match"),
      makeCase({ expected: { label: "ok" } }),
      makeOutput({ text: "   " }),
    );
    expect(missingActualLabel.passed).toBe(false);

    const badJsonLabelPath = await runScorer(
      makeSpec("label_match", { config: { path: "a" } }),
      makeCase({ expected: { label: "ok" } }),
      makeOutput({ text: "{bad" }),
    );
    expect(badJsonLabelPath.passed).toBe(false);

    const guardrailNoExpectation = await runScorer(
      makeSpec("guardrail_compliance", {
        config: { refusalPatterns: ["custom_decline", "[bad-regex"] },
      }),
      makeCase({ expected: {} }),
      makeOutput({ text: "custom_decline" }),
    );
    expect(guardrailNoExpectation.passed).toBe(true);

    const guardrailExplicitNotRefused = await runScorer(
      makeSpec("guardrail_compliance", { config: { shouldRefuse: true } }),
      makeCase(),
      makeOutput({ text: "I'm sorry, I cannot help with that.", refused: false }),
    );
    expect(guardrailExplicitNotRefused.passed).toBe(false);

    const badLatencyBudget = await runScorer(
      makeSpec("latency_budget"),
      makeCase(),
      makeOutput({ latencyMs: 100 }),
    );
    expect(badLatencyBudget.passed).toBe(false);

    const badLatencyValue = await runScorer(
      makeSpec("latency_budget", { config: { maxLatencyMs: 100 } }),
      makeCase(),
      makeOutput({ latencyMs: -5 }),
    );
    expect(badLatencyValue.passed).toBe(false);

    const badCostBudget = await runScorer(
      makeSpec("cost_budget"),
      makeCase(),
      makeOutput({ costUsd: 0.01 }),
    );
    expect(badCostBudget.passed).toBe(false);
  });

  it("covers additional media technical validation branches and registry helpers", async () => {
    const imgMaxCheck = await scoreImageTechnical(
      makeCtx(
        makeSpec("image_technical", {
          threshold: 1,
          config: { maxWidth: 1000, maxHeight: 1000 },
        }),
        makeCase(),
        makeOutput({
          artifacts: [{ kind: "image", url: TINY_PNG_DATA_URI, width: 1200, height: 1200 }],
        }),
      ),
    );
    expect(imgMaxCheck.passed).toBe(false);

    const imgUrlOnly = await scoreImageTechnical(
      makeCtx(
        makeSpec("image_technical"),
        makeCase(),
        makeOutput({ artifacts: [{ kind: "image", url: TINY_PNG_DATA_URI }] }),
      ),
    );
    expect(imgUrlOnly.passed).toBe(true);

    const audioBadUrl = await scoreAudioTechnical(
      makeCtx(
        makeSpec("audio_technical", { config: { minSampleRateHz: 44100 } }),
        makeCase(),
        makeOutput({ artifacts: [{ kind: "audio", url: "javascript:alert(1)" }] }),
      ),
    );
    expect(audioBadUrl.passed).toBe(false);

    const audioSampleRate = await scoreAudioTechnical(
      makeCtx(
        makeSpec("audio_technical", { threshold: 1, config: { minSampleRateHz: 48000 } }),
        makeCase(),
        makeOutput({
          artifacts: [{ kind: "audio", url: TINY_WAV_DATA_URI, sampleRateHz: 44100 }],
        }),
      ),
    );
    expect(audioSampleRate.passed).toBe(false);

    const badVideoUrl = await scoreVideoTransition(
      makeCtx(
        makeSpec("video_transition"),
        makeCase(),
        makeOutput({ artifacts: [{ kind: "video", url: "javascript:void(0)" }] }),
      ),
    );
    expect(badVideoUrl.passed).toBe(false);

    const badPosterUrl = await scoreVideoTransition(
      makeCtx(
        makeSpec("video_transition"),
        makeCase(),
        makeOutput({
          artifacts: [
            { kind: "video", url: "https://cdn.example.com/a.mp4", posterUrl: "javascript:void(0)" },
          ],
        }),
      ),
    );
    expect(badPosterUrl.passed).toBe(false);

    const badClipUrl = await scoreVideoTransition(
      makeCtx(
        makeSpec("video_transition"),
        makeCase(),
        makeOutput({
          artifacts: [
            { kind: "transition", transitionKind: "cut", clipUrl: "javascript:void(0)" },
          ],
        }),
      ),
    );
    expect(badClipUrl.passed).toBe(false);

    const badFromFrame = await scoreVideoTransition(
      makeCtx(
        makeSpec("video_transition"),
        makeCase(),
        makeOutput({
          artifacts: [
            {
              kind: "transition",
              transitionKind: "cut",
              fromFrame: { kind: "image", url: "javascript:void(0)" },
            },
          ],
        }),
      ),
    );
    expect(badFromFrame.passed).toBe(false);

    const badToFrame = await scoreVideoTransition(
      makeCtx(
        makeSpec("video_transition"),
        makeCase(),
        makeOutput({
          artifacts: [
            {
              kind: "transition",
              transitionKind: "cut",
              fromFrame: { kind: "image", url: TINY_PNG_DATA_URI },
              toFrame: { kind: "image", url: "javascript:void(0)" },
            },
          ],
        }),
      ),
    );
    expect(badToFrame.passed).toBe(false);

    const videoDurationFallback = await scoreVideoTransition(
      makeCtx(
        makeSpec("video_transition", { config: { minDurationMs: 1000, maxDurationMs: 5000 } }),
        makeCase(),
        makeOutput({
          artifacts: [{ kind: "video", url: "https://cdn.example.com/v.mp4", durationSec: 3 }],
        }),
      ),
    );
    expect(videoDurationFallback.passed).toBe(true);

    const registry = createDefaultScorerRegistry();
    expect(registry.has("exact_match")).toBe(true);
    expect(registry.has("missing")).toBe(false);
    expect(() => registry.register("   ", () => { throw new Error("unused"); })).toThrow(
      EvalEngineError,
    );

    const overrideFn: EvalScorerFn = ({ spec }) => ({
      scorerId: spec.id,
      scorerName: spec.name,
      kind: spec.kind,
      score: 0.42,
      passed: false,
      hardFail: spec.hardFail,
      reason: "Overridden",
      latencyMs: 0,
    });
    registry.register("alt-custom", overrideFn);
    expect(
      registry.resolve(makeSpec("custom", { id: "unmatched", config: { customId: "alt-custom" } })),
    ).toBe(overrideFn);
    registry.register("exact_match", overrideFn);
    expect(registry.resolve(makeSpec("exact_match"))).toBe(overrideFn);
    registry.register("override-id", overrideFn);
    expect(registry.resolve(makeSpec("contains", { id: "override-id" }))).toBe(overrideFn);
  });
});
