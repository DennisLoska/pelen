import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type { AiSettingsSnapshot } from "../../src/chat/index.js";
import {
  AiSettingsPanel,
  ProviderStatusList,
} from "../../src/ui/index.js";
import { defaultsSnapshot, fakeSettingsClient } from "./fixtures/ai-settings.js";

const usageSnapshot: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  providers: [
    {
      id: "anthropic",
      label: "Anthropic",
      state: "ready",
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
    },
  ],
};

describe("ProviderStatusList usage, budget progress, rate limits, and cooldown badges", () => {
  it("renders estimated spend, budget cap progressbar, remaining request/token/credit chips, and cooldown badges", async () => {
    const { container } = render(() => (
      <main>
        <ProviderStatusList providers={usageSnapshot.providers} ladder={["anthropic", "openai"]} />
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

  it("renders capUsd: 0 as a configured cap and marks positive spend or exceeded flag as 100% exceeded", () => {
    render(() => (
      <ProviderStatusList
        ladder={["spent-zero", "flagged-zero", "idle-zero"]}
        providers={[
          {
            id: "spent-zero",
            label: "Spent Zero Cap",
            state: "ready",
            usage: {
              requests: 2,
              inputTokens: 100,
              outputTokens: 50,
              estimatedCostUsd: 0.42,
              capUsd: 0,
            },
          },
          {
            id: "flagged-zero",
            label: "Flagged Zero Cap",
            state: "ready",
            usage: {
              requests: 0,
              inputTokens: 0,
              outputTokens: 0,
              estimatedCostUsd: 0,
              capUsd: 0,
              exceeded: true,
            },
          },
          {
            id: "idle-zero",
            label: "Idle Zero Cap",
            state: "ready",
            usage: {
              requests: 0,
              inputTokens: 0,
              outputTokens: 0,
              estimatedCostUsd: 0,
              capUsd: 0,
            },
          },
        ]}
      />
    ));

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);

    const spentRow = items[0]!;
    expect(within(spentRow).getByText("$0.420 / $0.00")).toBeInTheDocument();
    expect(within(spentRow).getByText("cap exceeded")).toBeInTheDocument();
    expect(within(spentRow).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

    const flaggedRow = items[1]!;
    expect(within(flaggedRow).getByText("$0.00 / $0.00")).toBeInTheDocument();
    expect(within(flaggedRow).getByText("cap exceeded")).toBeInTheDocument();
    expect(within(flaggedRow).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

    const idleRow = items[2]!;
    expect(within(idleRow).getByText("$0.00 / $0.00")).toBeInTheDocument();
    expect(within(idleRow).queryByText("cap exceeded")).toBeNull();
    expect(within(idleRow).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });
});

describe("AiSettingsPanel client mode end-to-end", () => {
  it("loads via AiSettingsClient, displays usage, budget and credits, and saves a picked model", async () => {
    const user = userEvent.setup();
    const client = fakeSettingsClient(usageSnapshot);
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

    await user.click(screen.getByRole("radio", { name: /Claude Sonnet/ }));
    await user.click(screen.getByRole("button", { name: "Save chat model" }));
    expect(await screen.findByText("Saved ladder")).toBeInTheDocument();
    expect(client.saveLadder).toHaveBeenCalledWith(
      {
        capability: "chat",
        expectedRevision: "r1",
        routes: [
          { provider: "anthropic", model: "claude-sonnet" },
          { provider: "openai", model: "gpt-x" },
          { provider: "opencode-go", model: "deepseek-v4" },
        ],
      },
      expect.any(AbortSignal),
    );
  });

  it("does not recreate the client controller when unused endpoint or fetch props change", async () => {
    const client = fakeSettingsClient(usageSnapshot);
    const [endpoint, setEndpoint] = createSignal("/api/ai-1");
    const fetchA = vi.fn() as unknown as typeof fetch;
    const fetchB = vi.fn() as unknown as typeof fetch;
    const [fetchImpl, setFetchImpl] = createSignal<typeof fetch>(fetchA);

    render(() => <AiSettingsPanel client={client} endpoint={endpoint()} fetch={fetchImpl()} />);

    await waitFor(() => expect(screen.getByText(/\$3\.50/)).toBeInTheDocument());
    expect(client.get).toHaveBeenCalledTimes(1);

    setEndpoint("/api/ai-2");
    setFetchImpl(() => fetchB);
    await Promise.resolve();
    await Promise.resolve();

    expect(client.get).toHaveBeenCalledTimes(1);
    expect(fetchA).not.toHaveBeenCalled();
    expect(fetchB).not.toHaveBeenCalled();
  });
});
