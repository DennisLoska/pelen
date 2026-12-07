import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiSettingsClient, AiSettingsSnapshot } from "../../src/chat/index.js";
import {
  AiSettingsPanel,
  ProviderStatusList,
  createAiSettings,
} from "../../src/ui/index.js";
import { defaultsSnapshot } from "./fixtures/ai-settings.js";

const usageSnapshot: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  providers: [
    {
      id: "anthropic",
      label: "Anthropic",
      state: "ready",
      ladderIndex: 0,
      usage: {
        requests: 14,
        inputTokens: 50_000,
        outputTokens: 12_000,
        estimatedCostUsd: 3.5,
        capUsd: 10,
        utilization: 0.35,
        exceeded: false,
      },
      rateLimits: {
        limitRequests: 500,
        remainingRequests: 480,
        limitTokens: 100_000,
        remainingTokens: 90_000,
        remainingCredits: 25,
      },
    },
    {
      id: "openai",
      label: "OpenAI",
      state: "cooldown",
      cooldownUntil: "2026-12-06T21:00:00.000Z",
      ladderIndex: 1,
      usage: {
        requests: 40,
        inputTokens: 200_000,
        outputTokens: 50_000,
        estimatedCostUsd: 12.0,
        capUsd: 10,
        utilization: 1.2,
        exceeded: true,
      },
      rateLimits: {
        balanceUsd: 4.25,
      },
    },
    {
      id: "opencode-go",
      label: "OpenCode Go",
      state: "unconfigured",
      ladderIndex: 2,
    },
  ],
};

describe("createAiSettings client seam", () => {
  it("supports an AiSettingsClient for refresh, save, and reset without fetch/endpoint", async () => {
    const updatedSnapshot: AiSettingsSnapshot = {
      ...usageSnapshot,
      source: "override",
      effective: { provider: "openai", model: "gpt-mini" },
      override: { provider: "openai", model: "gpt-mini" },
    };

    const client: AiSettingsClient = {
      get: vi.fn(async () => usageSnapshot),
      save: vi.fn(async () => updatedSnapshot),
      reset: vi.fn(async () => usageSnapshot),
    };

    await createRoot(async (dispose) => {
      const ctrl = createAiSettings({ client });

      await ctrl.refresh();
      expect(client.get).toHaveBeenCalledTimes(1);
      expect(ctrl.snapshot()).toEqual(usageSnapshot);
      expect(ctrl.error()).toBe(false);

      await ctrl.save({ provider: "openai", model: "gpt-mini" });
      expect(client.save).toHaveBeenCalledWith(
        { provider: "openai", model: "gpt-mini" },
        expect.any(AbortSignal),
      );
      expect(ctrl.snapshot()?.override).toEqual({ provider: "openai", model: "gpt-mini" });

      await ctrl.reset();
      expect(client.reset).toHaveBeenCalledTimes(1);
      expect(ctrl.snapshot()?.override).toBeNull();

      dispose();
    });
  });

  it("sets error state when client.get rejects without leaking raw error text", async () => {
    const client: AiSettingsClient = {
      get: vi.fn(async () => {
        throw new Error("SECRET_INTERNAL_STACK_TRACE");
      }),
      save: vi.fn(async () => usageSnapshot),
      reset: vi.fn(async () => usageSnapshot),
    };

    render(() => <AiSettingsPanel client={client} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load AI settings.");
    expect(document.body.textContent).not.toContain("SECRET_INTERNAL_STACK_TRACE");
  });
});

describe("ProviderStatusList usage, budget progress, rate limits, and cooldown badges", () => {
  it("renders estimated spend, budget cap progressbar, remaining request/token/credit chips, and cooldown badges", async () => {
    const { container } = render(() => (
      <main>
        <ProviderStatusList providers={usageSnapshot.providers} ladder={usageSnapshot.ladder} />
      </main>
    ));

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);

    const anthropicRow = items[0]!;
    expect(within(anthropicRow).getByText("Anthropic")).toBeInTheDocument();
    expect(within(anthropicRow).getByText(/\$3\.50/)).toBeInTheDocument();
    expect(within(anthropicRow).getByText(/480\/500 req/i)).toBeInTheDocument();
    expect(
      within(anthropicRow).getByText(/(?:90,000|90(?:\.0)?k)\s*\/\s*(?:100,000|100(?:\.0)?k)\s*tok/i),
    ).toBeInTheDocument();
    expect(within(anthropicRow).getByText(/25(?:\.00)?\s*(?:credits?|cr)|\$25\.00/i)).toBeInTheDocument();

    const progress = within(anthropicRow).getByRole("progressbar");
    expect(progress).toHaveAttribute("aria-valuemin", "0");
    expect(progress).toHaveAttribute("aria-valuemax", "100");
    expect(progress).toHaveAttribute("aria-valuenow", "35");

    const openaiRow = items[1]!;
    expect(within(openaiRow).getByText("cooldown")).toBeInTheDocument();
    expect(within(openaiRow).getByRole("time")).toHaveAttribute(
      "datetime",
      "2026-12-06T21:00:00.000Z",
    );
    expect(within(openaiRow).getByText(/\$12\.00/)).toBeInTheDocument();
    expect(within(openaiRow).getByText(/\$4\.25/)).toBeInTheDocument();
    const exceededProgress = within(openaiRow).getByRole("progressbar");
    expect(Number(exceededProgress.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(100);

    const unconfiguredRow = items[2]!;
    expect(within(unconfiguredRow).getByText("unconfigured")).toBeInTheDocument();
    expect(within(unconfiguredRow).queryByRole("progressbar")).toBeNull();

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("AiSettingsPanel client mode end-to-end", () => {
  it("loads via AiSettingsClient, displays usage/budget/credits, and saves/resets overrides", async () => {
    const user = userEvent.setup();
    const savedSnapshot: AiSettingsSnapshot = {
      ...usageSnapshot,
      source: "override",
      effective: { provider: "openai", model: "gpt-mini" },
      override: { provider: "openai", model: "gpt-mini" },
    };

    const client: AiSettingsClient = {
      get: vi.fn(async () => usageSnapshot),
      save: vi.fn(async () => savedSnapshot),
      reset: vi.fn(async () => usageSnapshot),
    };

    const { container } = render(() => (
      <main>
        <AiSettingsPanel client={client} />
      </main>
    ));

    await waitFor(() => expect(screen.getByText(/\$3\.50/)).toBeInTheDocument());
    expect(screen.getByText(/480\/500 req/i)).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(2);
    expect(client.get).toHaveBeenCalledTimes(1);

    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByText("gpt-mini"));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Model Override")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    await waitFor(() => expect(client.reset).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Deployment Defaults")).toBeInTheDocument();
  });
});
