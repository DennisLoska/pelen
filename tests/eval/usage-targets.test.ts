import { describe, expect, it, vi } from "vitest";

import type {
  Completion,
  CompletionRequest,
  Router,
  StructuredCompletion,
  StructuredRequest,
  Usage,
} from "../../src/ai/index.js";
import type { EvalCase, EvalTargetOutput } from "../../src/eval/index.js";
import {
  createPassthroughTarget,
  createRouterPromptTarget,
  createStructuredTarget,
  type EvalTargetContext,
} from "../../src/eval/server/targets.js";

function makeCase(overrides: Partial<EvalCase> = {}): EvalCase {
  const now = "2026-12-13T10:00:00.000Z";
  return {
    id: "case-target-1",
    datasetId: "ds-targets",
    input: { prompt: "Summarize the release notes." },
    expected: { text: "A short summary." },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCtx(overrides: Partial<EvalTargetContext> = {}): EvalTargetContext {
  return {
    signal: new AbortController().signal,
    runId: "run-target-1",
    datasetId: "ds-targets",
    caseId: "case-target-1",
    caseIndex: 0,
    ...overrides,
  };
}

function makeCompletion(options: {
  provider?: string;
  model?: string;
  usage?: Usage;
}): Completion {
  return {
    route: {
      provider: options.provider ?? "openai",
      model: options.model ?? "gpt-4o",
    },
    text: "summary",
    toolCalls: [],
    finishReason: "stop",
    ...(options.usage !== undefined ? { usage: options.usage } : {}),
  };
}

interface UsageEstimateArgs {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
}

function makePromptRouter(options: {
  completion: Completion;
  estimate?: (model: string, usage: UsageEstimateArgs) => number | undefined;
}) {
  const complete = vi.fn(async (_request: CompletionRequest) => {
    void _request;
    return options.completion;
  });
  const estimate = options.estimate !== undefined ? vi.fn(options.estimate) : undefined;
  return {
    router: {
      complete: complete as unknown as Router["complete"],
      ...(estimate !== undefined ? { usage: { estimate } } : {}),
    },
    complete,
    estimate,
  };
}

function makeStructuredRouter(options: {
  completion: Completion;
  value: unknown;
  estimate?: (model: string, usage: UsageEstimateArgs) => number | undefined;
}) {
  const completeObject = vi.fn(
    async <T,>(_request: StructuredRequest<T>): Promise<StructuredCompletion<T>> => {
      void _request;
      return {
        value: options.value as T,
        mode: "json_schema",
        completion: options.completion,
      };
    },
  );
  const estimate = options.estimate !== undefined ? vi.fn(options.estimate) : undefined;
  return {
    router: {
      completeObject: completeObject as unknown as Router["completeObject"],
      ...(estimate !== undefined ? { usage: { estimate } } : {}),
    },
    completeObject,
    estimate,
  };
}

const JSON_SCHEMA = {
  type: "object",
  properties: { label: { type: "string" } },
  required: ["label"],
} as const;

describe("createRouterPromptTarget usage accounting", () => {
  it("prices the serving route model, keeps cached input tokens and tags the router request", async () => {
    const { router, complete } = makePromptRouter({
      completion: makeCompletion({
        provider: "openai",
        model: "gpt-4.1",
        usage: { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 400 },
      }),
    });

    const target = createRouterPromptTarget({
      id: "prompt-target",
      name: "Prompt target",
      router,
      // The requested model differs from the serving route model on purpose.
      model: "gpt-4o",
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(output.provider).toBe("openai");
    expect(output.model).toBe("gpt-4.1");
    expect(output.inputTokens).toBe(1000);
    expect(output.outputTokens).toBe(500);
    expect(output.cachedInputTokens).toBe(400);
    // gpt-4.1: 600 uncached input at $2/M, 400 cached at $0.5/M, 500 output at $8/M.
    expect(output.costUsd).toBeCloseTo(0.0054, 12);

    expect(complete).toHaveBeenCalledTimes(1);
    const request = complete.mock.calls[0]?.[0];
    expect(request?.attribution).toEqual({
      scope: "eval",
      tags: { role: "target", runId: "run-target-1", caseId: "case-target-1" },
    });
  });

  it("prefers explicit options.pricing over router.usage.estimate", async () => {
    const { router, estimate } = makePromptRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 1000, outputTokens: 1000 },
      }),
      estimate: () => 9.99,
    });

    const target = createRouterPromptTarget({
      id: "priced-target",
      name: "Priced target",
      router,
      pricing: { "gpt-4o": { inputPerMillionUsd: 100, outputPerMillionUsd: 100 } },
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(output.costUsd).toBeCloseTo(0.2, 12);
    expect(estimate).not.toHaveBeenCalled();
  });

  it("prefers router.usage.estimate over DEFAULT_MODEL_PRICING", async () => {
    const { router, estimate } = makePromptRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 1000, outputTokens: 500, cachedInputTokens: 100 },
      }),
      estimate: () => 0.42,
    });

    const target = createRouterPromptTarget({ id: "router-priced", name: "Router priced", router });
    const output = await target.execute(makeCase(), makeCtx());

    expect(output.costUsd).toBeCloseTo(0.42, 12);
    expect(estimate).toHaveBeenCalledWith(
      "gpt-4o",
      expect.objectContaining({ inputTokens: 1000, outputTokens: 500, cachedInputTokens: 100 }),
    );
  });

  it("falls back to DEFAULT_MODEL_PRICING when the router exposes no usage estimate", async () => {
    const { router, complete } = makePromptRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 1000, outputTokens: 500 },
      }),
    });

    expect("usage" in router).toBe(false);

    const target = createRouterPromptTarget({ id: "default-priced", name: "Default priced", router });
    const output = await target.execute(makeCase(), makeCtx());

    expect(complete).toHaveBeenCalledTimes(1);
    // gpt-4o: 1000 input at $2.5/M plus 500 output at $10/M.
    expect(output.costUsd).toBeCloseTo(0.0075, 12);
  });

  it("keeps a known zero rate as costUsd 0 instead of dropping it", async () => {
    const { router } = makePromptRouter({
      completion: makeCompletion({
        model: "zero-model",
        usage: { inputTokens: 5000, outputTokens: 2000 },
      }),
    });

    const target = createRouterPromptTarget({
      id: "zero-priced",
      name: "Zero priced",
      router,
      pricing: { "zero-model": { inputPerMillionUsd: 0, outputPerMillionUsd: 0 } },
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(output.costUsd).toBe(0);
    expect(output.costIncomplete).toBeUndefined();
  });

  it("applies bare-model options.pricing overrides to models/-prefixed Gemini routes", async () => {
    const { router, estimate } = makePromptRouter({
      completion: makeCompletion({
        provider: "gemini",
        model: "models/gemini-4-hydrogen",
        usage: { inputTokens: 1_000_000, outputTokens: 500_000 },
      }),
      estimate: () => 9.99,
    });

    const target = createRouterPromptTarget({
      id: "gemini-override",
      name: "Gemini override",
      router,
      pricing: { "gemini-4-hydrogen": { inputPerMillionUsd: 0, outputPerMillionUsd: 0 } },
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(output.costUsd).toBe(0);
    expect(output.costIncomplete).toBeUndefined();
    expect(estimate).not.toHaveBeenCalled();
  });

  it("preserves costIncomplete: true for partial zero-token reports and unpriced zero-token completions", async () => {
    const partialZero = makePromptRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 0 },
      }),
    });
    const partialZeroTarget = createRouterPromptTarget({
      id: "partial-zero",
      name: "Partial zero",
      router: partialZero.router,
    });
    const partialOut = await partialZeroTarget.execute(makeCase(), makeCtx());
    expect(partialOut.inputTokens).toBe(0);
    expect(partialOut.outputTokens).toBeUndefined();
    expect(partialOut.costUsd).toBeUndefined();
    expect(partialOut.costIncomplete).toBe(true);

    const unpricedZero = makePromptRouter({
      completion: makeCompletion({
        model: "mystery-model",
        usage: { inputTokens: 0, outputTokens: 0 },
      }),
    });
    const unpricedZeroTarget = createRouterPromptTarget({
      id: "unpriced-zero",
      name: "Unpriced zero",
      router: unpricedZero.router,
    });
    const unpricedOut = await unpricedZeroTarget.execute(makeCase(), makeCtx());
    expect(unpricedOut.inputTokens).toBe(0);
    expect(unpricedOut.outputTokens).toBe(0);
    expect(unpricedOut.costUsd).toBeUndefined();
    expect(unpricedOut.costIncomplete).toBe(true);
  });

  it("leaves costUsd undefined for a model with unknown pricing", async () => {
    const { router } = makePromptRouter({
      completion: makeCompletion({
        model: "mystery-model",
        usage: { inputTokens: 500, outputTokens: 100 },
      }),
    });

    const target = createRouterPromptTarget({ id: "unknown-priced", name: "Unknown priced", router });
    const output = await target.execute(makeCase(), makeCtx());

    expect(output.costUsd).toBeUndefined();
    expect(output.inputTokens).toBe(500);
    expect(output.outputTokens).toBe(100);
  });

  it("omits usage fields when the completion reports no token usage", async () => {
    const { router } = makePromptRouter({ completion: makeCompletion({ model: "gpt-4o" }) });

    const target = createRouterPromptTarget({ id: "no-usage", name: "No usage", router });
    const output = await target.execute(makeCase(), makeCtx());

    expect(output.inputTokens).toBeUndefined();
    expect(output.outputTokens).toBeUndefined();
    expect(output.cachedInputTokens).toBeUndefined();
    expect(output.costUsd).toBeUndefined();
  });

  it("preserves reported counts and omits costUsd when only outputTokens or inputTokens is reported", async () => {
    const outputOnlyRouter = makePromptRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { outputTokens: 500 },
      }),
      estimate: () => 0.99,
    });
    const outputOnlyTarget = createRouterPromptTarget({
      id: "output-only",
      name: "Output only",
      router: outputOnlyRouter.router,
      pricing: { "gpt-4o": { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10 } },
    });

    const outputOnly = await outputOnlyTarget.execute(makeCase(), makeCtx());
    expect(outputOnly.inputTokens).toBeUndefined();
    expect(outputOnly.outputTokens).toBe(500);
    expect(outputOnly.costUsd).toBeUndefined();
    expect(outputOnlyRouter.estimate).not.toHaveBeenCalled();

    const inputOnlyRouter = makePromptRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 1000 },
      }),
      estimate: () => 0.99,
    });
    const inputOnlyTarget = createRouterPromptTarget({
      id: "input-only",
      name: "Input only",
      router: inputOnlyRouter.router,
    });

    const inputOnly = await inputOnlyTarget.execute(makeCase(), makeCtx());
    expect(inputOnly.inputTokens).toBe(1000);
    expect(inputOnly.outputTokens).toBeUndefined();
    expect(inputOnly.costUsd).toBeUndefined();
    expect(inputOnlyRouter.estimate).not.toHaveBeenCalled();
  });

  it("omits costUsd and drops invalid cachedInputTokens when cachedInputTokens is invalid", async () => {
    const { router, estimate } = makePromptRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 1000, outputTokens: 500, cachedInputTokens: -10 },
      }),
      estimate: () => 0.42,
    });
    const target = createRouterPromptTarget({
      id: "invalid-cached",
      name: "Invalid cached",
      router,
      pricing: { "gpt-4o": { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10 } },
    });

    const output = await target.execute(makeCase(), makeCtx());
    expect(output.inputTokens).toBe(1000);
    expect(output.outputTokens).toBe(500);
    expect(output.cachedInputTokens).toBeUndefined();
    expect(output.costUsd).toBeUndefined();
    expect(estimate).not.toHaveBeenCalled();
  });
});

describe("createStructuredTarget usage accounting", () => {
  it("records usage, cached tokens, cost and attribution for the structured request", async () => {
    const { router, completeObject, estimate } = makeStructuredRouter({
      completion: makeCompletion({
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        usage: { inputTokens: 800, outputTokens: 200, cachedInputTokens: 300 },
      }),
      value: { label: "billing" },
      estimate: () => 0.03,
    });

    const target = createStructuredTarget<{ label: string }>({
      id: "structured-target",
      name: "Structured target",
      router,
      schemaName: "ticket_label",
      jsonSchema: JSON_SCHEMA,
    });

    const output: EvalTargetOutput = await target.execute(makeCase(), makeCtx());

    expect(output.json).toEqual({ label: "billing" });
    expect(output.provider).toBe("anthropic");
    expect(output.model).toBe("claude-sonnet-4-5");
    expect(output.inputTokens).toBe(800);
    expect(output.outputTokens).toBe(200);
    expect(output.cachedInputTokens).toBe(300);
    expect(output.costUsd).toBeCloseTo(0.03, 12);

    expect(estimate).toHaveBeenCalledWith(
      "claude-sonnet-4-5",
      expect.objectContaining({ inputTokens: 800, outputTokens: 200, cachedInputTokens: 300 }),
    );

    expect(completeObject).toHaveBeenCalledTimes(1);
    const request = completeObject.mock.calls[0]?.[0];
    expect(request?.attribution).toEqual({
      scope: "eval",
      tags: { role: "target", runId: "run-target-1", caseId: "case-target-1" },
    });
  });

  it("falls back to DEFAULT_MODEL_PRICING with a completeObject-only router", async () => {
    const { router, completeObject } = makeStructuredRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 1000, outputTokens: 500 },
      }),
      value: { label: "support" },
    });

    expect("usage" in router).toBe(false);

    const target = createStructuredTarget<{ label: string }>({
      id: "structured-default",
      name: "Structured default",
      router,
      schemaName: "ticket_label",
      jsonSchema: JSON_SCHEMA,
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(completeObject).toHaveBeenCalledTimes(1);
    expect(output.costUsd).toBeCloseTo(0.0075, 12);
  });

  it("leaves costUsd undefined for unknown models and keeps explicit pricing authoritative", async () => {
    const unknown = makeStructuredRouter({
      completion: makeCompletion({ model: "mystery-model", usage: { inputTokens: 10, outputTokens: 4 } }),
      value: { label: "x" },
      estimate: () => undefined,
    });
    const priced = makeStructuredRouter({
      completion: makeCompletion({ model: "gpt-4o", usage: { inputTokens: 100, outputTokens: 100 } }),
      value: { label: "y" },
      estimate: () => 0.5,
    });

    const unknownTarget = createStructuredTarget<{ label: string }>({
      id: "structured-unknown",
      name: "Structured unknown",
      router: unknown.router,
      schemaName: "ticket_label",
      jsonSchema: JSON_SCHEMA,
    });
    const pricedTarget = createStructuredTarget<{ label: string }>({
      id: "structured-priced",
      name: "Structured priced",
      router: priced.router,
      pricing: { "gpt-4o": { inputPerMillionUsd: 10, outputPerMillionUsd: 10 } },
      schemaName: "ticket_label",
      jsonSchema: JSON_SCHEMA,
    });

    expect((await unknownTarget.execute(makeCase(), makeCtx())).costUsd).toBeUndefined();
    expect(unknown.estimate).toHaveBeenCalledTimes(1);
    expect((await pricedTarget.execute(makeCase(), makeCtx())).costUsd).toBeCloseTo(0.002, 12);
    expect(priced.estimate).not.toHaveBeenCalled();
  });

  it("uses router.usage.estimate for custom models absent from DEFAULT_MODEL_PRICING", async () => {
    const { router, estimate } = makeStructuredRouter({
      completion: makeCompletion({
        model: "custom-private-model",
        usage: { inputTokens: 100, outputTokens: 50, cachedInputTokens: 25 },
      }),
      value: { label: "custom" },
      estimate: () => 0.015,
    });

    const target = createStructuredTarget<{ label: string }>({
      id: "structured-custom-pricing",
      name: "Structured custom pricing",
      router,
      schemaName: "ticket_label",
      jsonSchema: JSON_SCHEMA,
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(output.costUsd).toBeCloseTo(0.015, 12);
    expect(output.cachedInputTokens).toBe(25);
    expect(estimate).toHaveBeenCalledWith(
      "custom-private-model",
      expect.objectContaining({ inputTokens: 100, outputTokens: 50, cachedInputTokens: 25 }),
    );
  });

  it("applies bare-model options.pricing overrides to models/-prefixed Gemini routes", async () => {
    const { router, estimate } = makeStructuredRouter({
      completion: makeCompletion({
        provider: "gemini",
        model: "models/gemini-4-hydrogen",
        usage: { inputTokens: 1_000_000, outputTokens: 500_000 },
      }),
      value: { label: "ok" },
      estimate: () => 9.99,
    });

    const target = createStructuredTarget<{ label: string }>({
      id: "structured-gemini-override",
      name: "Structured gemini override",
      router,
      pricing: { "gemini-4-hydrogen": { inputPerMillionUsd: 0, outputPerMillionUsd: 0 } },
      schemaName: "ticket_label",
      jsonSchema: JSON_SCHEMA,
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(output.costUsd).toBe(0);
    expect(output.costIncomplete).toBeUndefined();
    expect(estimate).not.toHaveBeenCalled();
  });

  it("preserves costIncomplete: true for partial token reports on structured targets", async () => {
    const { router } = makeStructuredRouter({
      completion: makeCompletion({
        model: "gpt-4o",
        usage: { inputTokens: 0 },
      }),
      value: { label: "partial" },
    });

    const target = createStructuredTarget<{ label: string }>({
      id: "structured-partial",
      name: "Structured partial",
      router,
      schemaName: "ticket_label",
      jsonSchema: JSON_SCHEMA,
    });

    const output = await target.execute(makeCase(), makeCtx());

    expect(output.inputTokens).toBe(0);
    expect(output.outputTokens).toBeUndefined();
    expect(output.costUsd).toBeUndefined();
    expect(output.costIncomplete).toBe(true);
  });
});

describe("createPassthroughTarget cachedInputTokens sanitization", () => {
  it("retains valid cachedInputTokens and drops negative or non-finite values", async () => {
    const target = createPassthroughTarget({ id: "passthrough-usage", name: "Passthrough usage" });

    const validOutput = await target.execute(
      makeCase({
        input: {
          prompt: "p",
          variables: {
            output: {
              text: "ok",
              latencyMs: 5,
              inputTokens: 100,
              outputTokens: 20,
              cachedInputTokens: 30,
              costUsd: 0.01,
            },
          },
        },
      }),
      makeCtx(),
    );
    expect(validOutput.cachedInputTokens).toBe(30);

    const invalidOutput = await target.execute(
      makeCase({
        input: {
          prompt: "p",
          variables: {
            output: {
              text: "ok",
              latencyMs: 5,
              cachedInputTokens: -10,
            },
          },
        },
      }),
      makeCtx(),
    );
    expect(invalidOutput.cachedInputTokens).toBeUndefined();

    const incompleteOutput = await target.execute(
      makeCase({
        input: {
          prompt: "p",
          variables: {
            output: {
              text: "ok",
              latencyMs: 5,
              inputTokens: 0,
              costIncomplete: true,
            },
          },
        },
      }),
      makeCtx(),
    );
    expect(incompleteOutput.costIncomplete).toBe(true);
    expect(incompleteOutput.inputTokens).toBe(0);
  });
});
