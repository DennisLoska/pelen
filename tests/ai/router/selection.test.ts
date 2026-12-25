import { describe, expect, it } from "vitest";

import { normalizeConfig } from "../../../src/ai/config.js";
import type { NormalizedRouterConfig } from "../../../src/ai/config.js";
import { PelenError, ModelNotAllowedError } from "../../../src/ai/errors.js";
import { custom } from "../../../src/ai/providers/custom.js";
import { opencodeGo } from "../../../src/ai/providers/opencode-go.js";
import { selectRoutes } from "../../../src/ai/router/selection.js";
import type {
  ModelDefinition,
  ModelMatcher,
  ProviderConfig,
  ProviderId,
  Route,
  RouteLadder,
} from "../../../src/ai/types.js";
import { fakeTransport } from "../helpers/fake-transport.js";

interface ProviderOptions {
  readonly defaultModel?: string;
  readonly allow?: readonly ModelMatcher[];
  readonly models?: readonly ModelDefinition[];
}

function provider(id: string, options: ProviderOptions = {}): ProviderConfig {
  return custom({
    id,
    defaultModel: options.defaultModel ?? `${id}-default`,
    transport: fakeTransport(),
    ...(options.allow !== undefined ? { allow: options.allow } : {}),
    ...(options.models !== undefined ? { models: options.models } : {}),
  });
}

function build(
  providers: readonly ProviderConfig[],
  fallback?: readonly (ProviderId | Route)[],
): NormalizedRouterConfig {
  return normalizeConfig(fallback === undefined ? { providers } : { providers, fallback });
}

function expectRouteUnresolved(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("route_unresolved");
    return;
  }

  throw new Error("expected route selection to throw route_unresolved");
}

function expectInvalidLadder(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PelenError);
    expect((error as PelenError).code).toBe("invalid_request");
    return;
  }

  throw new Error("expected route selection to throw invalid_request");
}

describe("selectRoutes", () => {
  it("follows the configured ladder defaults when there is no override", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const selection = selectRoutes(config, {});

    expect(selection.pinned).toBe(false);
    expect(selection.routes).toEqual([
      { provider: "alpha", model: "alpha-default" },
      { provider: "beta", model: "beta-default" },
    ]);
  });

  it("pins only the first ladder route when fallback is false with no override", () => {
    const config = build([provider("alpha"), provider("beta")], ["beta", "alpha"]);

    const selection = selectRoutes(config, { fallback: false });

    expect(selection.pinned).toBe(true);
    expect(selection.routes).toEqual([{ provider: "beta", model: "beta-default" }]);
  });

  it("selects a provider's default model for a provider-only override", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const selection = selectRoutes(config, { provider: "beta" });

    expect(selection.pinned).toBe(true);
    expect(selection.routes).toEqual([{ provider: "beta", model: "beta-default" }]);
  });

  it("selects the exact route for an explicit provider and model override", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const selection = selectRoutes(config, { provider: "beta", model: "beta-special" });

    expect(selection.pinned).toBe(true);
    expect(selection.routes).toEqual([{ provider: "beta", model: "beta-special" }]);
  });

  it("normalizes a matching provider/model prefix without stripping unrelated namespaces", () => {
    const config = build([provider("proxy", { allow: ["proxy-default", "meta/llama-3"] })]);

    const prefixed = selectRoutes(config, { model: "proxy/meta/llama-3" });
    expect(prefixed.routes).toEqual([{ provider: "proxy", model: "meta/llama-3" }]);

    const namespaced = selectRoutes(config, { model: "meta/llama-3" });
    expect(namespaced.routes).toEqual([{ provider: "proxy", model: "meta/llama-3" }]);
  });

  it("tries an explicit override first and then the remaining ladder defaults with fallback true", () => {
    const config = build([provider("alpha"), provider("beta"), provider("gamma")]);

    const selection = selectRoutes(
      config,
      { provider: "alpha", model: "alpha-alt", fallback: true },
    );

    expect(selection.pinned).toBe(false);
    expect(selection.routes).toEqual([
      { provider: "alpha", model: "alpha-alt" },
      { provider: "beta", model: "beta-default" },
      { provider: "gamma", model: "gamma-default" },
    ]);
  });

  it("pins an explicit override when fallback is not requested", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const selection = selectRoutes(config, { provider: "alpha", model: "alpha-alt" });

    expect(selection.pinned).toBe(true);
    expect(selection.routes).toEqual([{ provider: "alpha", model: "alpha-alt" }]);
  });

  it("resolves a model-only override uniquely across catalog and default models", () => {
    const config = build([
      provider("alpha", { models: [{ id: "shared-model" }] }),
      provider("beta", { models: [{ id: "beta-model" }] }),
    ]);

    const fromCatalog = selectRoutes(config, { model: "shared-model" });
    expect(fromCatalog.pinned).toBe(true);
    expect(fromCatalog.routes).toEqual([{ provider: "alpha", model: "shared-model" }]);

    const fromDefault = selectRoutes(config, { model: "beta-default" });
    expect(fromDefault.routes).toEqual([{ provider: "beta", model: "beta-default" }]);
  });

  it("resolves a model-only override through an explicit allowlist", () => {
    const config = build([
      provider("alpha", { allow: ["alpha-*"] }),
      provider("gamma", { allow: ["gamma-*"] }),
    ]);

    const selection = selectRoutes(config, { model: "gamma-turbo" });

    expect(selection.routes).toEqual([{ provider: "gamma", model: "gamma-turbo" }]);
  });

  it("rejects a model-only override that matches multiple providers ambiguously", () => {
    const config = build([
      provider("alpha", { defaultModel: "same-model" }),
      provider("beta", { defaultModel: "same-model" }),
    ]);

    expectRouteUnresolved(() => selectRoutes(config, { model: "same-model" }));
  });

  it("rejects a model-only override that matches no provider", () => {
    const config = build([provider("alpha"), provider("beta")]);

    expectRouteUnresolved(() => selectRoutes(config, { model: "mystery-model" }));
  });

  it("does not treat a missing allowlist as ownership of an unknown model", () => {
    const config = build([provider("alpha")]);

    expectRouteUnresolved(() => selectRoutes(config, { model: "alpha-unknown" }));
  });

  it("rejects a disallowed model before any transport call", () => {
    const transport = fakeTransport();
    const config = build([
      custom({
        id: "alpha",
        defaultModel: "alpha-default",
        allow: ["alpha-*"],
        transport,
      }),
    ]);

    expect(() => selectRoutes(config, { provider: "alpha", model: "beta-model" })).toThrow(
      ModelNotAllowedError,
    );

    expect(transport.completionRequests).toHaveLength(0);
    expect(transport.streamRequests).toHaveLength(0);
    expect(transport.requests).toHaveLength(0);
  });

  it("rejects an unknown provider", () => {
    const config = build([provider("alpha")]);

    expectRouteUnresolved(() => selectRoutes(config, { provider: "ghost" }));
    expectRouteUnresolved(() => selectRoutes(config, { provider: "ghost", model: "ghost-model" }));
  });
});

describe("selectRoutes with an edited request ladder", () => {
  it("selects the request ladder routes in order and preserves literal model IDs", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const selection = selectRoutes(config, {
      ladder: [
        { provider: "beta", model: "vendor/fast" },
        { provider: "alpha", model: "alpha-new" },
      ],
    });

    expect(selection.pinned).toBe(false);
    expect(selection.routes).toEqual([
      { provider: "beta", model: "vendor/fast" },
      { provider: "alpha", model: "alpha-new" },
    ]);
  });

  it("selects only the first request ladder route when fallback is false", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const selection = selectRoutes(config, {
      fallback: false,
      ladder: [
        { provider: "beta", model: "vendor/fast" },
        { provider: "alpha", model: "alpha-new" },
      ],
    });

    expect(selection.pinned).toBe(true);
    expect(selection.routes).toEqual([{ provider: "beta", model: "vendor/fast" }]);
  });

  it("selects a provider-only pin's model from the request ladder or its deployment default", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const fromLadder = selectRoutes(config, {
      provider: "alpha",
      ladder: [
        { provider: "beta", model: "vendor/fast" },
        { provider: "alpha", model: "alpha-new" },
      ],
    });
    expect(fromLadder.pinned).toBe(true);
    expect(fromLadder.routes).toEqual([{ provider: "alpha", model: "alpha-new" }]);

    const fromDeployment = selectRoutes(config, {
      provider: "beta",
      ladder: [{ provider: "alpha", model: "alpha-new" }],
    });
    expect(fromDeployment.pinned).toBe(true);
    expect(fromDeployment.routes).toEqual([{ provider: "beta", model: "beta-default" }]);
  });

  it("runs an explicit pin first and removes its provider from the remaining request ladder", () => {
    const config = build([provider("alpha"), provider("beta")]);

    const selection = selectRoutes(config, {
      provider: "alpha",
      model: "alpha-legacy",
      fallback: true,
      ladder: [
        { provider: "beta", model: "vendor/fast" },
        { provider: "alpha", model: "alpha-new" },
      ],
    });

    expect(selection.pinned).toBe(false);
    expect(selection.routes).toEqual([
      { provider: "alpha", model: "alpha-legacy" },
      { provider: "beta", model: "vendor/fast" },
    ]);
  });

  it("uses selected models as additional evidence for model-only ownership", () => {
    const config = build([provider("alpha"), provider("beta"), provider("gamma")]);
    const ladder = [
      { provider: "beta", model: "vendor/fast" },
      { provider: "alpha", model: "gamma-default" },
    ];

    expect(selectRoutes(config, { model: "vendor/fast", ladder }).routes).toEqual([ladder[0]]);
    expectRouteUnresolved(() => selectRoutes(config, { model: "gamma-default", ladder }));
  });

  it.each([
    ["null", null],
    ["a non-array", {}],
    ["a non-object row", [null]],
    ["a non-string model", [{ provider: "alpha", model: 42 }]],
    ["a sparse array", new Array<unknown>(1)],
  ])(
    "rejects %s as a Ladder even when a Provider is pinned",
    (_label, ladder) => {
      const config = build([provider("alpha")]);

      expectInvalidLadder(() => selectRoutes(config, { provider: "alpha", ladder: ladder as RouteLadder }));
    },
  );

  it.each([
    ["an empty ladder", []],
    [
      "a duplicate provider and model pair",
      [
        { provider: "beta", model: "beta-default" },
        { provider: "beta", model: "beta-default" },
      ],
    ],
    ["an unknown provider", [{ provider: "ghost", model: "ghost-model" }]],
    ["a whitespace-only provider", [{ provider: "   ", model: "beta-default" }]],
    ["a whitespace-only model", [{ provider: "beta", model: "  " }]],
    ["a padded provider", [{ provider: " beta", model: "beta-default" }]],
    ["a padded model", [{ provider: "beta", model: "beta-default " }]],
    ["a blank provider", [{ provider: "", model: "beta-default" }]],
  ] as [string, readonly { provider: string; model: string }[]][])(
    "rejects %s with invalid_request",
    (_label, ladder) => {
      const config = build([provider("alpha"), provider("beta")]);

      expectInvalidLadder(() => selectRoutes(config, { ladder }));
    },
  );

  it("rejects a registered provider that is missing from the deployment ladder", () => {
    const config = build(
      [provider("alpha"), provider("beta"), provider("gamma")],
      ["alpha", "beta"],
    );

    expectInvalidLadder(() =>
      selectRoutes(config, { ladder: [{ provider: "gamma", model: "gamma-default" }] }),
    );
  });

  it("rejects an edited model outside the provider allowlist before any transport call", () => {
    const transport = fakeTransport();
    const config = build([
      custom({ id: "alpha", defaultModel: "alpha-default", allow: ["alpha-*"], transport }),
    ]);

    expectInvalidLadder(() =>
      selectRoutes(config, { ladder: [{ provider: "alpha", model: "beta-model" }] }),
    );

    expect(transport.completionRequests).toHaveLength(0);
    expect(transport.streamRequests).toHaveLength(0);
    expect(transport.requests).toHaveLength(0);
  });

  it("rejects an unmapped model on a strict OpenCode Go provider", () => {
    const config = build([
      opencodeGo({
        id: "go",
        defaultModel: "deepseek-v4.1-flash",
        apiKey: "test-key",
        strictProtocols: true,
        protocols: { "deepseek-v4.1-flash": "openai-chat" },
      }),
    ]);

    expectInvalidLadder(() =>
      selectRoutes(config, { ladder: [{ provider: "go", model: "unmapped-model" }] }),
    );
  });
});

describe("selectRoutes with a repeated provider", () => {
  const ladder: RouteLadder = [
    { provider: "alpha", model: "alpha-1" },
    { provider: "beta", model: "beta-1" },
    { provider: "alpha", model: "alpha-2" },
  ];
  const config = build([provider("alpha"), provider("beta")]);

  it("walks every step in order", () => {
    expect(selectRoutes(config, { ladder })).toEqual({ routes: ladder, pinned: false });
  });

  it("walks repeated deployment steps", () => {
    const deployed = build([provider("alpha"), provider("beta")], ["alpha", "beta", { provider: "alpha", model: "alpha-2" }]);
    expect(selectRoutes(deployed, {}).routes).toEqual([
      { provider: "alpha", model: "alpha-default" },
      { provider: "beta", model: "beta-default" },
      { provider: "alpha", model: "alpha-2" },
    ]);
  });

  it("uses the first step for a provider-only pin with a request ladder", () => {
    expect(selectRoutes(config, { provider: "alpha", ladder }).routes).toEqual([ladder[0]]);
  });

  it("uses the default model for a provider-only pin without a request ladder", () => {
    const deployed = build([provider("alpha")], [{ provider: "alpha", model: "alpha-2" }]);
    expect(selectRoutes(deployed, { provider: "alpha" }).routes).toEqual([{ provider: "alpha", model: "alpha-default" }]);
  });

  it("resolves a bare model from any step and counts its provider once", () => {
    expect(selectRoutes(config, { model: "alpha-2", ladder }).routes).toEqual([ladder[2]]);
    const deployed = build([provider("alpha"), provider("beta")], ["alpha", "beta", { provider: "alpha", model: "alpha-2" }]);
    expect(selectRoutes(deployed, { model: "alpha-2" }).routes).toEqual([{ provider: "alpha", model: "alpha-2" }]);
  });

  it("keeps the pinned provider's other steps when it repeats", () => {
    expect(selectRoutes(config, { provider: "alpha", model: "alpha-2", fallback: true, ladder }).routes)
      .toEqual([ladder[2], ladder[0], ladder[1]]);
    expect(selectRoutes(config, { provider: "alpha", model: "alpha-3", fallback: true, ladder }).routes)
      .toEqual([{ provider: "alpha", model: "alpha-3" }, ...ladder]);
  });
});
