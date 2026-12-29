import { describe, expect, it } from "vitest";

import { isNonResponseFormatCapabilityError, PelenError } from "../../../src/ai/errors.js";
import {
  classifyHttpFailure,
  hasOpenCodeGoUsageLimitIdentifier,
  isOpenCodeGoMissingSession,
  isOpenCodeGoUsageLimit,
} from "../../../src/ai/transports/http-errors.js";
import type { Route } from "../../../src/ai/types.js";

const route: Route = { provider: "openai", model: "gpt-4.1" };

describe("classifyHttpFailure", () => {
  it("classifies HTTP 429 as rate_limited and preserves retryAfterMs", () => {
    const error = classifyHttpFailure({ route, status: 429, retryAfter: "3" });

    expect(error).toBeInstanceOf(PelenError);
    expect(error.code).toBe("rate_limited");
    expect(error.status).toBe(429);
    expect(error.retryAfterMs).toBe(3_000);
  });

  it("keeps 429 rate_limited when the provider code is unknown", () => {
    expect(
      classifyHttpFailure({ route, status: 429, providerCode: "totally_unknown_code" }).code,
    ).toBe("rate_limited");
  });

  it.each([500, 502, 503, 504])("classifies HTTP %i as provider_unavailable", (status) => {
    expect(classifyHttpFailure({ route, status }).code).toBe("provider_unavailable");
  });

  it("classifies a network failure as provider_unavailable", () => {
    expect(classifyHttpFailure({ route, networkFailure: true }).code).toBe(
      "provider_unavailable",
    );
  });

  it.each([401, 403])("classifies HTTP %i as auth by default", (status) => {
    expect(classifyHttpFailure({ route, status }).code).toBe("auth");
  });

  it.each(["content_policy_violation", "policy_violation"])(
    "classifies an explicit policy denial code %s as policy",
    (providerCode) => {
      expect(classifyHttpFailure({ route, status: 403, providerCode }).code).toBe("policy");
    },
  );

  it("classifies HTTP 408 as timeout", () => {
    expect(classifyHttpFailure({ route, status: 408 }).code).toBe("timeout");
  });

  it.each([400, 404, 422])("classifies arbitrary HTTP %i as invalid_request", (status) => {
    expect(classifyHttpFailure({ route, status }).code).toBe("invalid_request");
  });

  const unsupportedCases: readonly {
    status: number;
    parameter?: string;
    providerCode?: string;
  }[] = [
    { status: 400, parameter: "response_format" },
    { status: 400, parameter: "prompt_cache_key" },
    { status: 422, parameter: "response_format" },
    { status: 422, parameter: "prompt_cache_key" },
    { status: 400, providerCode: "unsupported_parameter" },
    { status: 400, providerCode: "unsupported_value" },
    { status: 422, providerCode: "unsupported_parameter" },
  ];

  it.each(unsupportedCases)(
    "classifies structured unsupported capability evidence %j",
    (input) => {
      expect(classifyHttpFailure({ route, ...input }).code).toBe("unsupported_capability");
    },
  );

  it("classifies an aborted caller signal as aborted", () => {
    const controller = new AbortController();
    controller.abort();

    expect(classifyHttpFailure({ route, signal: controller.signal }).code).toBe("aborted");
  });

  const ambiguousCases: readonly {
    status: number;
    parameter?: string;
    providerCode?: string;
  }[] = [
    { status: 400, providerCode: "rate_limit_exceeded" },
    { status: 400, providerCode: "something_unsupported" },
    { status: 400, parameter: "messages" },
  ];

  it.each(ambiguousCases)(
    "does not infer capability or rate-limit codes from ambiguous evidence %j",
    (input) => {
      const error = classifyHttpFailure({ route, ...input });

      expect(error.code).toBe("invalid_request");
      expect(error.code).not.toBe("rate_limited");
      expect(error.code).not.toBe("unsupported_capability");
    },
  );

  const additionalUnsupportedCodes: readonly {
    status: number;
    parameter?: string;
    providerCode: string;
  }[] = [
    { status: 400, providerCode: "unknown_parameter" },
    { status: 400, providerCode: "unsupported_feature" },
    { status: 422, providerCode: "feature_not_supported" },
  ];

  it.each(additionalUnsupportedCodes)(
    "classifies explicit unsupported provider code %j as unsupported_capability",
    (input) => {
      expect(classifyHttpFailure({ route, ...input }).code).toBe("unsupported_capability");
    },
  );

  const capabilityParamValidationCases: readonly {
    status: number;
    parameter: string;
    providerCode: string;
  }[] = [
    { status: 400, parameter: "prompt_cache_key", providerCode: "invalid_value" },
    { status: 400, parameter: "response_format", providerCode: "invalid_value" },
    { status: 422, parameter: "prompt_cache_key", providerCode: "invalid_value" },
    { status: 422, parameter: "response_format", providerCode: "invalid_value" },
    { status: 400, parameter: "prompt_cache_key", providerCode: "invalid_request_error" },
    { status: 400, parameter: "response_format", providerCode: "invalid_request_error" },
    { status: 400, parameter: "prompt_cache_key", providerCode: "invalid_type" },
    { status: 400, parameter: "response_format", providerCode: "invalid_type" },
  ];

  it.each(capabilityParamValidationCases)(
    "classifies validation failures on capability parameters as invalid_request %j",
    (input) => {
      const error = classifyHttpFailure({ route, ...input });

      expect(error.code).toBe("invalid_request");
      expect(error.code).not.toBe("unsupported_capability");
    },
  );

  const unrelatedParameterUnsupportedCases: readonly {
    status: number;
    parameter: string;
    providerCode: string;
  }[] = [
    { status: 400, parameter: "seed", providerCode: "unsupported_parameter" },
    { status: 400, parameter: "logprobs", providerCode: "unsupported_parameter" },
    { status: 400, parameter: "max_tokens", providerCode: "unsupported_value" },
    { status: 422, parameter: "seed", providerCode: "unsupported_parameter" },
    { status: 422, parameter: "temperature", providerCode: "unsupported_value" },
    { status: 400, parameter: "messages", providerCode: "unknown_parameter" },
    { status: 400, parameter: "logprobs", providerCode: "unsupported_feature" },
    { status: 422, parameter: "max_tokens", providerCode: "feature_not_supported" },
  ];

  it.each(unrelatedParameterUnsupportedCases)(
    "classifies unsupported codes on unrelated parameters as invalid_request %j",
    (input) => {
      const error = classifyHttpFailure({ route, ...input });

      expect(error.code).toBe("invalid_request");
      expect(error.code).not.toBe("unsupported_capability");
    },
  );

  const capabilityParamUnsupportedCases: readonly {
    status: number;
    parameter: string;
    providerCode: string;
  }[] = [
    { status: 400, parameter: "prompt_cache_key", providerCode: "unsupported_parameter" },
    { status: 400, parameter: "response_format", providerCode: "unsupported_value" },
    { status: 422, parameter: "prompt_cache_key", providerCode: "unknown_parameter" },
    { status: 422, parameter: "response_format", providerCode: "unsupported_feature" },
  ];

  it.each(capabilityParamUnsupportedCases)(
    "classifies unsupported codes on capability parameters as unsupported_capability %j",
    (input) => {
      expect(classifyHttpFailure({ route, ...input }).code).toBe("unsupported_capability");
    },
  );

  it("preserves policy classification on 400 even when an unrelated parameter is present", () => {
    expect(
      classifyHttpFailure({
        route,
        status: 400,
        parameter: "messages",
        providerCode: "content_policy_violation",
      }).code,
    ).toBe("policy");
  });
});

describe("OpenCode Go MissingSessionID classification", () => {
  const goRoute: Route = { provider: "opencode-go", model: "deepseek-v4.1-flash" };
  const nested = { type: "error", error: { type: "MissingSessionID", message: "m" } };

  it("recognizes only the exact identifier in type or code, top-level or nested", () => {
    expect(isOpenCodeGoMissingSession(nested)).toBe(true);
    expect(isOpenCodeGoMissingSession({ error: { code: "MissingSessionID" } })).toBe(true);
    expect(isOpenCodeGoMissingSession({ type: "MissingSessionID" })).toBe(true);
    expect(isOpenCodeGoMissingSession({ code: "MissingSessionID" })).toBe(true);
    for (const payload of [
      undefined,
      null,
      "MissingSessionID",
      { message: "MissingSessionID" },
      { error: { message: "MissingSessionID" } },
      { error: { name: "MissingSessionID" } },
      { error: "MissingSessionID" },
      { type: "missingsessionid" },
      { error: { type: "MissingSessionID " } },
      { error: { error: { type: "MissingSessionID" } } },
    ]) {
      expect(isOpenCodeGoMissingSession(payload)).toBe(false);
    }
  });

  it("maps to route-local configuration only for the actual Go kind at HTTP 400", () => {
    const error = classifyHttpFailure({ route: goRoute, status: 400, providerKind: "opencode-go", errorPayload: nested, providerCode: "MissingSessionID" });
    expect(error.code).toBe("configuration");
    expect(error.status).toBe(400);
    expect(error.route).toEqual(goRoute);
  });

  it("keeps generic semantics for other kinds, statuses and missing kind", () => {
    for (const providerKind of [undefined, "openai", "anthropic", "openai-compatible", "custom"] as const) {
      expect(classifyHttpFailure({ route: goRoute, status: 400, ...(providerKind !== undefined ? { providerKind } : {}), errorPayload: nested, providerCode: "MissingSessionID" }).code).toBe("invalid_request");
    }
    expect(classifyHttpFailure({ route: goRoute, status: 422, providerKind: "opencode-go", errorPayload: nested }).code).toBe("invalid_request");
    expect(classifyHttpFailure({ route: goRoute, status: 401, providerKind: "opencode-go", errorPayload: nested }).code).toBe("auth");
    expect(classifyHttpFailure({ route: goRoute, status: 429, providerKind: "opencode-go", errorPayload: nested, retryAfter: "2" })).toMatchObject({ code: "rate_limited", retryAfterMs: 2_000 });
    expect(classifyHttpFailure({ route: goRoute, providerKind: "opencode-go", errorPayload: nested }).code).toBe("internal");
  });

  it("maps a status-less in-stream Go error event and leaves cancellation first", () => {
    expect(classifyHttpFailure({ route: goRoute, providerKind: "opencode-go", errorPayload: nested, streamEvent: true }).code).toBe("configuration");
    const controller = new AbortController();
    controller.abort();
    expect(classifyHttpFailure({ route: goRoute, status: 400, providerKind: "opencode-go", errorPayload: nested, signal: controller.signal }).code).toBe("aborted");
  });
});

describe("in-stream SSE error classification", () => {
  const sseRoute: Route = { provider: "openai", model: "gpt-6-luna" };
  const goRoute: Route = { provider: "opencode-go", model: "deepseek-v4.1-flash" };

  it.each([
    ["rate_limit_error", "rate_limited"],
    ["rate_limit_exceeded", "rate_limited"],
    ["insufficient_quota", "rate_limited"],
    ["server_error", "provider_unavailable"],
    ["overloaded_error", "provider_unavailable"],
    ["api_error", "provider_unavailable"],
    ["service_unavailable", "provider_unavailable"],
    ["upstream_error", "provider_unavailable"],
    ["internal_error", "provider_unavailable"],
    ["timeout_error", "timeout"],
    ["request_timeout", "timeout"],
    ["authentication_error", "auth"],
    ["permission_error", "auth"],
    ["invalid_api_key", "auth"],
    ["content_policy_violation", "policy"],
    ["policy_violation", "policy"],
    ["content_filter", "policy"],
    ["safety_violation", "policy"],
    ["unsupported_parameter", "unsupported_capability"],
    ["unsupported_value", "unsupported_capability"],
    ["invalid_request_error", "invalid_request"],
    ["not_found_error", "invalid_request"],
    ["request_too_large", "invalid_request"],
    ["context_length_exceeded", "invalid_request"],
  ] as const)("maps exact SSE token %s to %s when streamEvent is true", (token, expected) => {
    const byCode = classifyHttpFailure({
      route: sseRoute,
      providerCode: token,
      streamEvent: true,
      retryAfter: "4",
    });
    expect(byCode.code).toBe(expected);
    if (expected === "rate_limited" || expected === "provider_unavailable") {
      expect(byCode.retryAfterMs).toBe(4_000);
    }

    const byType = classifyHttpFailure({
      route: sseRoute,
      providerCode: "unrecognized_vendor_subcode",
      providerType: token,
      streamEvent: true,
    });
    expect(byType.code).toBe(expected);
  });

  it("prioritizes providerCode over providerType and requires streamEvent: true", () => {
    expect(
      classifyHttpFailure({
        route: sseRoute,
        providerCode: "rate_limit_exceeded",
        providerType: "invalid_request_error",
        streamEvent: true,
      }).code,
    ).toBe("rate_limited");

    expect(
      classifyHttpFailure({
        route: sseRoute,
        providerCode: "rate_limit_exceeded",
        streamEvent: false,
      }).code,
    ).toBe("internal");

    expect(
      classifyHttpFailure({
        route: sseRoute,
        providerCode: "overloaded",
        streamEvent: true,
      }).code,
    ).toBe("internal");
  });

  it("guards SSE unsupported capability tokens with UNSUPPORTED_CAPABILITY_PARAMETERS", () => {
    const unsupportedTemp = classifyHttpFailure({
      route: sseRoute,
      providerCode: "unsupported_value",
      providerType: "invalid_request_error",
      parameter: "temperature",
      streamEvent: true,
    });
    expect(unsupportedTemp.code).toBe("invalid_request");

    const unsupportedSeed = classifyHttpFailure({
      route: sseRoute,
      providerCode: "unsupported_parameter",
      parameter: "seed",
      streamEvent: true,
    });
    expect(unsupportedSeed.code).toBe("invalid_request");

    const unsupportedCacheKey = classifyHttpFailure({
      route: sseRoute,
      providerCode: "unsupported_parameter",
      parameter: "prompt_cache_key",
      streamEvent: true,
    });
    expect(unsupportedCacheKey.code).toBe("unsupported_capability");
    expect(isNonResponseFormatCapabilityError(unsupportedCacheKey)).toBe(true);

    const unsupportedResponseFormat = classifyHttpFailure({
      route: sseRoute,
      providerCode: "unsupported_parameter",
      parameter: "response_format",
      streamEvent: true,
    });
    expect(unsupportedResponseFormat.code).toBe("unsupported_capability");
    expect(isNonResponseFormatCapabilityError(unsupportedResponseFormat)).toBe(false);

    const unsupportedWithoutParam = classifyHttpFailure({
      route: sseRoute,
      providerCode: "unsupported_parameter",
      streamEvent: true,
    });
    expect(unsupportedWithoutParam.code).toBe("unsupported_capability");
    expect(isNonResponseFormatCapabilityError(unsupportedWithoutParam)).toBe(false);
  });

  it("matches top-level GoUsageLimitError non-recursively in hasOpenCodeGoUsageLimitIdentifier", () => {
    expect(hasOpenCodeGoUsageLimitIdentifier({ type: "GoUsageLimitError" })).toBe(true);
    expect(hasOpenCodeGoUsageLimitIdentifier({ code: "GoUsageLimitError" })).toBe(true);
    expect(hasOpenCodeGoUsageLimitIdentifier({ name: "GoUsageLimitError" })).toBe(true);
    for (const value of [
      undefined,
      null,
      "GoUsageLimitError",
      { message: "GoUsageLimitError" },
      { type: "gousagelimiterror" },
      { error: { name: "GoUsageLimitError" } },
      { error: { type: "GoUsageLimitError" } },
      { error: { code: "GoUsageLimitError" } },
    ]) {
      expect(hasOpenCodeGoUsageLimitIdentifier(value)).toBe(false);
    }
  });

  it("recognizes OpenCode Go GoUsageLimitError in type, code, or name for opencode-go only", () => {
    expect(isOpenCodeGoUsageLimit({ name: "GoUsageLimitError" })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { name: "GoUsageLimitError" } })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { type: "GoUsageLimitError" } })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { code: "GoUsageLimitError" } })).toBe(true);
    expect(isOpenCodeGoUsageLimit({ error: { message: "GoUsageLimitError" } })).toBe(false);
    expect(isOpenCodeGoUsageLimit({ error: { error: { name: "GoUsageLimitError" } } })).toBe(false);

    expect(
      classifyHttpFailure({
        route: goRoute,
        providerKind: "opencode-go",
        errorPayload: { error: { name: "GoUsageLimitError", message: "quota" } },
        streamEvent: true,
      }).code,
    ).toBe("rate_limited");

    expect(
      classifyHttpFailure({
        route: goRoute,
        providerKind: "openai",
        errorPayload: { error: { name: "GoUsageLimitError", message: "quota" } },
        streamEvent: true,
      }).code,
    ).toBe("internal");
  });
});
