import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type {
  AiLadderClient,
  AiLadderState,
  AiLadderWrite,
  AiModelOverride,
  AiProviderModelOption,
  AiProviderModels,
  AiProviderModelSource,
  AiProviderStatus,
  AiSettingsSnapshot,
} from "../../src/chat/index.js";
import {
  LadderEditorCore,
  type LadderEditorCoreProps,
} from "../../src/ui/ai/fallback-ladder-editor.js";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../src/ui/primitives/collapsible.js";

const CHECKED_AT = "2026-12-30T05:00:00.000Z";

const providers: AiProviderStatus[] = [
  { id: "anthropic", label: "Anthropic", state: "ready" },
  { id: "openai", label: "OpenAI", state: "ready" },
  { id: "lmstudio", label: "LM Studio", state: "ready" },
  { id: "gemini", label: "Gemini", state: "unconfigured" },
];

const chatLadderState: AiLadderState = {
  revision: "chat-rev-1",
  deployment: [
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    { provider: "openai", model: "gpt-6.2-sol" },
  ],
  saved: null,
  invalid: false,
};

const embeddingLadderState: AiLadderState = {
  revision: "emb-rev-1",
  deployment: [
    { provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" },
  ],
  saved: null,
  invalid: false,
};

function modelOption(
  provider: string,
  model: string,
  source: AiProviderModelSource = "live",
): AiProviderModelOption {
  return { provider, model, label: model, capabilities: [], source };
}

const discoveryByProvider: Record<string, AiProviderModels> = {
  lmstudio: {
    provider: "lmstudio",
    models: [
      modelOption("lmstudio", "text-embedding-qwen3-embedding-8b", "live"),
      modelOption("lmstudio", "text-embedding-nomic-v1.5", "live"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  openai: {
    provider: "openai",
    models: [
      modelOption("openai", "text-embedding-3-small", "catalog"),
      modelOption("openai", "text-embedding-3-large", "catalog"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  gemini: {
    provider: "gemini",
    models: [modelOption("gemini", "gemini-embedding-001", "catalog")],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  anthropic: {
    provider: "anthropic",
    models: [
      modelOption("anthropic", "claude-sonnet-5-5", "live"),
      modelOption("anthropic", "claude-opus-5-5", "live"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
};

type SnapshotWithCapabilityLadders = AiSettingsSnapshot & {
  capabilityLadders?: {
    embedding?: AiLadderState;
  };
};

function makeSnapshot(
  embeddingRoutes: readonly AiModelOverride[] | null,
  embeddingRevision: string,
): SnapshotWithCapabilityLadders {
  return {
    source: "defaults",
    effective: { provider: "anthropic", model: "claude-sonnet-5-5" },
    override: null,
    ladder: ["anthropic", "openai"],
    providers,
    catalog: [],
    quickPicks: [],
    updatedAt: CHECKED_AT,
    ladderSettings: chatLadderState,
    capabilityLadders: {
      embedding: {
        revision: embeddingRevision,
        deployment: embeddingLadderState.deployment,
        saved: embeddingRoutes === null ? null : [...embeddingRoutes],
        invalid: false,
      },
    },
  };
}

function makeClient(
  saveImpl?: (input: AiLadderWrite) => Promise<AiSettingsSnapshot>,
): {
  client: AiLadderClient;
  save: ReturnType<typeof vi.fn>;
  models: ReturnType<typeof vi.fn>;
  refreshModels: ReturnType<typeof vi.fn>;
} {
  let rev = 1;
  const save = vi.fn(
    saveImpl ??
      (async (input: AiLadderWrite) => {
        rev += 1;
        return makeSnapshot(input.routes, `emb-rev-${rev}`);
      }),
  );
  const models = vi.fn(async (provider: string) => ({
    ...(discoveryByProvider[provider] ?? {
      provider,
      models: [],
      issues: [],
      checkedAt: CHECKED_AT,
    }),
  }));
  const refreshModels = vi.fn(async (provider: string) => ({
    ...(discoveryByProvider[provider] ?? {
      provider,
      models: [],
      issues: [],
      checkedAt: CHECKED_AT,
    }),
  }));
  return { client: { save, models, refreshModels }, save, models, refreshModels };
}

function renderCore(props: Partial<LadderEditorCoreProps> = {}) {
  return render(() => (
    <LadderEditorCore
      state={embeddingLadderState}
      providers={providers}
      activeOverride={null}
      {...props}
    />
  ));
}

describe("LadderEditorCore", () => {
  it("supports variant='embedded' without rendering a SettingsCard heading wrapper and passes axe", async () => {
    const { client } = makeClient();
    const { container } = render(() => (
      <main>
        <LadderEditorCore
          variant="embedded"
          state={embeddingLadderState}
          providers={providers}
          activeOverride={null}
          client={client}
          eligibleProviders={["lmstudio", "openai"]}
          labels={{ routesList: "Embedding fallback routes" }}
        />
      </main>
    ));

    expect(screen.queryByRole("heading")).toBeNull();
    expect(container.querySelector('[data-slot="settings-card-trigger"]')).toBeNull();
    const list = screen.getByRole("list", { name: "Embedding fallback routes" });
    expect(list).toBeInTheDocument();
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("resets draft and revision from stateOf(snapshot) on save without leaking chat ladderSettings", async () => {
    const user = userEvent.setup();
    const { client, save } = makeClient();
    const onSaved = vi.fn();
    const [state, setState] = createSignal<AiLadderState>(embeddingLadderState);

    render(() => (
      <LadderEditorCore
        variant="embedded"
        state={state()}
        providers={providers}
        activeOverride={null}
        client={client}
        eligibleProviders={["lmstudio", "openai"]}
        stateOf={(snapshot) =>
          (snapshot as SnapshotWithCapabilityLadders).capabilityLadders?.embedding
        }
        onSaved={(snapshot) => {
          onSaved(snapshot);
          const next = (snapshot as SnapshotWithCapabilityLadders).capabilityLadders?.embedding;
          if (next) setState(next);
        }}
        labels={{ routesList: "Embedding fallback routes" }}
      />
    ));

    // Add an OpenAI embedding step (outside deployment!)
    await user.click(screen.getByRole("button", { name: "Add fallback step" }));
    const group = screen.getByRole("group", { name: "Add fallback step" });
    await user.click(within(group).getByRole("combobox", { name: "Provider" }));
    await user.click(await screen.findByRole("option", { name: "OpenAI" }));

    await waitFor(() =>
      expect(within(group).getByRole("combobox", { name: "Model" })).toHaveTextContent(
        "text-embedding-3-small",
      ),
    );
    await user.click(within(group).getByRole("button", { name: "Add step" }));

    const list = screen.getByRole("list", { name: "Embedding fallback routes" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);

    // Save: snapshot.ladderSettings still has chat routes (anthropic/openai),
    // but stateOf(snapshot) returns the updated embedding ladder (lmstudio + openai, emb-rev-2).
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith(
      {
        expectedRevision: "emb-rev-1",
        routes: [
          { provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" },
          { provider: "openai", model: "text-embedding-3-small" },
        ],
      },
      expect.any(AbortSignal),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);

    // Draft must stay on the embedding routes (NOT anthropic/claude-sonnet-5-5 from snapshot.ladderSettings)
    const rowsAfterSave = within(list).getAllByRole("listitem");
    expect(rowsAfterSave).toHaveLength(2);
    expect(rowsAfterSave[0]).toHaveTextContent("LM Studio");
    expect(rowsAfterSave[1]).toHaveTextContent("OpenAI");
    expect(screen.queryByText(/Anthropic/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeDisabled();

    // A second save must carry the updated embedding revision ("emb-rev-2"), proving base updated from stateOf
    await user.click(screen.getByRole("button", { name: "Move OpenAI up" }));
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).toEqual({
      expectedRevision: "emb-rev-2",
      routes: [
        { provider: "openai", model: "text-embedding-3-small" },
        { provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" },
      ],
    });
  });

  it("falls back to props.state when stateOf(snapshot) returns undefined", async () => {
    const user = userEvent.setup();
    const { client, save } = makeClient(async () => ({
      ...makeSnapshot(null, "emb-rev-2"),
      capabilityLadders: {},
    }));

    renderCore({
      variant: "embedded",
      client,
      eligibleProviders: ["lmstudio", "openai"],
      stateOf: (snapshot) =>
        (snapshot as SnapshotWithCapabilityLadders).capabilityLadders?.embedding,
    });

    await user.click(screen.getByRole("button", { name: "Add fallback step" }));
    const group = screen.getByRole("group", { name: "Add fallback step" });
    await waitFor(() =>
      expect(within(group).getByRole("combobox", { name: "Model" })).toHaveTextContent(
        "text-embedding-nomic-v1.5",
      ),
    );
    await user.click(within(group).getByRole("button", { name: "Add step" }));
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    // Falls back to props.state (embeddingLadderState), NOT chat ladderSettings
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("LM Studio");
  });

  it("respects eligibleProviders for adding steps, filtering deployment add-back, empty deployment, and empty eligible list", async () => {
    const user = userEvent.setup();
    const { client } = makeClient();

    // Case 1: eligibleProviders includes openai & gemini outside deployment, excludes anthropic in deployment
    const { unmount } = render(() => (
      <LadderEditorCore
        variant="embedded"
        state={chatLadderState}
        providers={providers}
        activeOverride={null}
        client={client}
        eligibleProviders={["openai", "openai", "gemini"]}
      />
    ));

    // Open Add step form: only OpenAI and Gemini are offered (deduplicated), NOT Anthropic
    await user.click(screen.getByRole("button", { name: "Add fallback step" }));
    const group = screen.getByRole("group", { name: "Add fallback step" });
    await user.click(within(group).getByRole("combobox", { name: "Provider" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((el) => el.textContent?.trim())).toEqual(["OpenAI", "Gemini"]);
    await user.keyboard("{Escape}");

    // Removing Anthropic must NOT show a quick "Add Anthropic" button since anthropic is not eligible
    await user.click(screen.getByRole("button", { name: "Remove Anthropic" }));
    expect(screen.queryByRole("button", { name: "Add Anthropic" })).toBeNull();
    unmount();

    // Case 2: empty deployment + non-empty eligibleProviders allows adding the first step
    const emptyState: AiLadderState = {
      revision: "empty-rev-1",
      deployment: [],
      saved: null,
      invalid: false,
    };
    const { unmount: unmountEmpty } = render(() => (
      <LadderEditorCore
        variant="embedded"
        state={emptyState}
        providers={providers}
        activeOverride={null}
        client={client}
        eligibleProviders={["lmstudio", "openai"]}
      />
    ));

    const addBtn = screen.getByRole("button", { name: "Add fallback step" });
    expect(addBtn).toBeEnabled();
    await user.click(addBtn);
    const addGroup = screen.getByRole("group", { name: "Add fallback step" });
    await waitFor(() =>
      expect(within(addGroup).getByRole("combobox", { name: "Model" })).toHaveTextContent(
        "text-embedding-qwen3-embedding-8b",
      ),
    );
    await user.click(within(addGroup).getByRole("button", { name: "Add step" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeEnabled();
    unmountEmpty();

    // Case 3: empty eligibleProviders disables adding without showing a max-step limit note
    renderCore({
      variant: "embedded",
      client,
      eligibleProviders: [],
    });
    expect(screen.getByRole("button", { name: "Add fallback step" })).toBeDisabled();
    expect(screen.queryByText(/maximum of/i)).toBeNull();
  });

  it("supports configurable accessible labels so chat and non-chat ladders coexist with unique names", async () => {
    const user = userEvent.setup();
    const { client } = makeClient();

    const { container } = render(() => (
      <main>
        <LadderEditorCore
          variant="card"
          state={chatLadderState}
          providers={providers}
          activeOverride={{ provider: "anthropic", model: "claude-sonnet-5-5" }}
          client={client}
        />
        <LadderEditorCore
          variant="embedded"
          state={embeddingLadderState}
          providers={providers}
          activeOverride={{ provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" }}
          client={client}
          eligibleProviders={["lmstudio", "openai"]}
          labels={{
            routesList: "Embedding fallback routes",
            pinnedNotice: (model) =>
              `Embedding is pinned to ${model}. Clear the embedding override to use this ladder.`,
            addStepButton: "Add embedding step",
            addStepGroup: "Add embedding fallback step",
            saveButton: "Save embedding ladder",
            discardButton: "Discard embedding changes",
            resetButton: "Reset embedding defaults",
          }}
        />
      </main>
    ));

    // Default chat labels stay identical for E2E compatibility
    expect(screen.getByRole("heading", { name: "Fallback ladder" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Fallback routes" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Chat is pinned to claude-sonnet-5-5. Clear the model override to use this ladder.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add fallback step" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset to defaults" })).toBeInTheDocument();

    // Non-chat labels are distinct and accessible
    expect(screen.getByRole("list", { name: "Embedding fallback routes" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Embedding is pinned to text-embedding-qwen3-embedding-8b. Clear the embedding override to use this ladder.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save embedding ladder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Discard embedding changes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset embedding defaults" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add embedding step" }));
    expect(screen.getByRole("group", { name: "Add embedding fallback step" })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("works cleanly inside a collapsed disclosure section when expanded via keyboard", async () => {
    const user = userEvent.setup();
    const { client } = makeClient();

    const { container } = render(() => (
      <main>
        <Collapsible defaultOpen={false}>
          <CollapsibleTrigger>Embedding fallback ladder</CollapsibleTrigger>
          <CollapsibleContent>
            <LadderEditorCore
              variant="embedded"
              state={embeddingLadderState}
              providers={providers}
              activeOverride={null}
              client={client}
              eligibleProviders={["lmstudio", "openai"]}
              labels={{ routesList: "Embedding fallback routes" }}
            />
          </CollapsibleContent>
        </Collapsible>
      </main>
    ));

    const trigger = screen.getByRole("button", { name: "Embedding fallback ladder" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Embedding fallback routes" })).toBeNull();

    trigger.focus();
    await user.keyboard("{Enter}");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("list", { name: "Embedding fallback routes" })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });
});
