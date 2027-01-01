import { render, screen, within } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { describe, expect, it } from "vitest";
import type { AiProviderStatus, AiSettingsSnapshot } from "../../src/chat/index.js";
import { createAiSettings, ProviderStatusList, type ProviderStatusListProps } from "../../src/ui/index.js";
import { defaultsSnapshot, fakeSettingsClient, voiceSnapshot, withSavedLadder } from "./fixtures/ai-settings.js";

const usage = { requests: 14, inputTokens: 50_000, outputTokens: 12_000, estimatedCostUsd: 3.5, capUsd: 10 };
const providers: AiProviderStatus[] = [
  {
    id: "anthropic", label: "Anthropic", state: "ready",
    usage: { ...usage, utilization: 0.35, exceeded: false },
    rateLimits: { limitRequests: 500, remainingRequests: 480, limitTokens: 100_000, remainingTokens: 90_000, remainingCredits: 25 },
  },
  {
    id: "openai", label: "OpenAI", state: "cooldown", cooldownUntil: "2026-12-06T21:00:00.000Z",
    usage: { ...usage, estimatedCostUsd: 12, utilization: 1.2, exceeded: true },
    rateLimits: { balanceUsd: 4.25 },
  },
  { id: "opencode-go", label: "OpenCode Go", state: "unconfigured" },
];

async function setup(snapshot: AiSettingsSnapshot, props: Partial<ProviderStatusListProps> = {}) {
  const settings = createAiSettings({ client: fakeSettingsClient(snapshot) });
  const view = render(() => <ProviderStatusList settings={settings} {...props} />);
  return { ...view, rows: await screen.findAllByRole("listitem") };
}

describe("ProviderStatusList", () => {
  it("lists every provider with its state, cost and limits", async () => {
    const { rows, container } = await setup({ ...defaultsSnapshot, providers });
    expect(rows).toHaveLength(3);
    const first = within(rows[0]!);
    expect(first.getByText("Anthropic")).toBeInTheDocument();
    expect(first.getByText("ready")).toBeInTheDocument();
    expect(first.getByText("$3.50 / $10.00")).toBeInTheDocument();
    expect(first.getByText("480/500 req")).toBeInTheDocument();
    expect(first.getByText(/90.*\/100.* tok/)).toBeInTheDocument();
    expect(first.getByText("25 credits")).toBeInTheDocument();
    expect(first.getByRole("progressbar", { name: "Anthropic budget usage" })).toHaveAttribute("aria-valuenow", "35");

    const second = within(rows[1]!);
    expect(second.getByText(/cooldown until/)).toBeInTheDocument();
    expect(second.getByRole("time")).toHaveAttribute("datetime", "2026-12-06T21:00:00.000Z");
    expect(second.getByText("cap exceeded")).toBeInTheDocument();
    expect(second.getByText("Balance $4.25")).toBeInTheDocument();
    expect(second.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

    expect(rows[2]).toHaveTextContent("unconfigured");
    expect(within(rows[2]!).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("treats a budget of zero as a budget", async () => {
    const zero = { ...usage, capUsd: 0 };
    const { rows } = await setup({
      ...defaultsSnapshot,
      providers: [
        { id: "spent", state: "ready", usage: { ...zero, estimatedCostUsd: 0.42 } },
        { id: "flagged", state: "ready", usage: { ...zero, estimatedCostUsd: 0, exceeded: true } },
        { id: "idle", state: "ready", usage: { ...zero, estimatedCostUsd: 0 } },
      ],
    });
    expect(rows.map((row) => within(row).getByRole("progressbar").getAttribute("aria-valuenow"))).toEqual(["100", "100", "0"]);
    expect(rows.map((row) => within(row).queryByText("cap exceeded") !== null)).toEqual([true, true, false]);
  });

  it("shows only the wanted details", async () => {
    const { rows } = await setup({ ...defaultsSnapshot, providers }, { fields: ["usage"] });
    expect(rows[0]).toHaveTextContent("$3.50");
    expect(rows[0]).not.toHaveTextContent("ready");
    expect(rows[0]).not.toHaveTextContent("req");
  });

  it("lists the providers of one capability in ladder order, with the state they have there", async () => {
    const snapshot = withSavedLadder(voiceSnapshot, "transcription", [
      { provider: "gemini", model: "gemini-2.5-flash" }, { provider: "openai", model: "gpt-4o-transcribe" },
    ]);
    const { rows } = await setup(snapshot, { capability: "transcription" });
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Google Gemini.*unconfigured/),
      // OpenAI is in cooldown for text only.
      expect.stringMatching(/OpenAI.*ready/),
    ]);
    expect(screen.getByRole("group", { name: "Speech-to-text providers" })).toHaveAttribute("data-capability", "transcription");
  });
});
