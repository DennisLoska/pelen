import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import type {
  AiLadderState,
  AiModelsQuery,
  AiProviderModelOption,
  AiProviderModels,
  AiProviderModelSource,
  AiProviderStatus,
  AiRoute,
  AiSettingsClient,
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
import { defaultsSnapshot, withCapability } from "./fixtures/ai-settings.js";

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
    capability: "embedding",
    provider: "lmstudio",
    models: [
      modelOption("lmstudio", "text-embedding-qwen3-embedding-8b", "live"),
      modelOption("lmstudio", "text-embedding-nomic-v1.5", "live"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  openai: {
    capability: "embedding",
    provider: "openai",
    models: [
      modelOption("openai", "text-embedding-3-small", "catalog"),
      modelOption("openai", "text-embedding-3-large", "catalog"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  gemini: {
    capability: "embedding",
    provider: "gemini",
    models: [modelOption("gemini", "gemini-embedding-001", "catalog")],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  anthropic: {
    capability: "embedding",
    provider: "anthropic",
    models: [
      modelOption("anthropic", "claude-sonnet-5-5", "live"),
      modelOption("anthropic", "claude-opus-5-5", "live"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
};

/** Snapshot whose chat and embedding ladders differ. */
function makeSnapshot(routes: readonly AiRoute[] | null, revision: string): AiSettingsSnapshot {
  return withCapability(
    withCapability(defaultsSnapshot, "chat", { ladder: chatLadderState }),
    "embedding",
    { ladder: { ...embeddingLadderState, revision, saved: routes } },
  );
}

function makeClient() {
  let rev = 1;
  const saveLadder = vi.fn<AiSettingsClient["saveLadder"]>(async ({ routes }) =>
    makeSnapshot(routes, `emb-rev-${++rev}`));
  const models = vi.fn(async ({ provider, capability }: AiModelsQuery): Promise<AiProviderModels> => ({
    ...(discoveryByProvider[provider] ?? { provider, models: [], issues: [], checkedAt: CHECKED_AT }),
    capability,
  }));
  return { client: { saveLadder, models }, save: saveLadder, models };
}

function renderCore(props: Partial<LadderEditorCoreProps> = {}) {
  return render(() => (
    <LadderEditorCore
      capability="embedding"
      state={embeddingLadderState}
      providers={providers}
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
          capability="embedding"
          state={embeddingLadderState}
          providers={providers}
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

  it("resets draft and revision from its own capability on save, not from the chat ladder", async () => {
    const user = userEvent.setup();
    const { client, save } = makeClient();
    const onSaved = vi.fn();
    const [state, setState] = createSignal<AiLadderState>(embeddingLadderState);

    render(() => (
      <LadderEditorCore
        variant="embedded"
        capability="embedding"
        state={state()}
        providers={providers}
        client={client}
        eligibleProviders={["lmstudio", "openai"]}
        onSaved={(snapshot) => {
          onSaved(snapshot);
          setState(snapshot.capabilities.embedding!.ladder!);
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

    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith(
      {
        capability: "embedding",
        expectedRevision: "emb-rev-1",
        routes: [
          { provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" },
          { provider: "openai", model: "text-embedding-3-small" },
        ],
      },
      expect.any(AbortSignal),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);

    // Draft must stay on the embedding routes
    const rowsAfterSave = within(list).getAllByRole("listitem");
    expect(rowsAfterSave).toHaveLength(2);
    expect(rowsAfterSave[0]).toHaveTextContent("LM Studio");
    expect(rowsAfterSave[1]).toHaveTextContent("OpenAI");
    expect(screen.queryByText(/Anthropic/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeDisabled();

    // A second save must carry the updated embedding revision ("emb-rev-2")
    await user.click(screen.getByRole("button", { name: "Move OpenAI up" }));
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).toEqual({
      capability: "embedding",
      expectedRevision: "emb-rev-2",
      routes: [
        { provider: "openai", model: "text-embedding-3-small" },
        { provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" },
      ],
    });
  });

  it("respects eligibleProviders for adding steps, filtering deployment add-back, empty deployment, and empty eligible list", async () => {
    const user = userEvent.setup();
    const { client } = makeClient();

    // Case 1: eligibleProviders includes openai & gemini outside deployment, excludes anthropic in deployment
    const { unmount } = render(() => (
      <LadderEditorCore
        variant="embedded"
        capability="chat"
        state={chatLadderState}
        providers={providers}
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
        capability="embedding"
        state={emptyState}
        providers={providers}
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
          capability="chat"
          state={chatLadderState}
          providers={providers}
          client={client}
        />
        <LadderEditorCore
          variant="embedded"
          capability="embedding"
          state={embeddingLadderState}
          providers={providers}
          client={client}
          eligibleProviders={["lmstudio", "openai"]}
          labels={{
            routesList: "Embedding fallback routes",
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
    expect(screen.getByRole("button", { name: "Add fallback step" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset to defaults" })).toBeInTheDocument();

    // Non-chat labels are distinct and accessible
    expect(screen.getByRole("list", { name: "Embedding fallback routes" })).toBeInTheDocument();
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
              capability="embedding"
              state={embeddingLadderState}
              providers={providers}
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
