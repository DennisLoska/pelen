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
  AiModelsClient,
  AiProviderModelOption,
  AiProviderModels,
  AiProviderModelSource,
  AiProviderStatus,
  AiSettingsSnapshot,
} from "../../src/chat/index.js";
import { MAX_LADDER_ROUTES as SERVER_LIMIT } from "../../src/chat/ladder-routes.js";
import {
  FallbackLadderEditor,
  type FallbackLadderEditorProps,
} from "../../src/ui/ai/fallback-ladder-editor.js";
import { MAX_LADDER_ROUTES } from "../../src/ui/ai/merge-models.js";
import {
  createModelsController,
  type AiModelsController,
} from "../../src/ui/ai/create-models-controller.js";

const CHECKED_AT = "2026-12-13T10:00:00.000Z";

const ladderProviders: AiProviderStatus[] = [
  { id: "anthropic", label: "Anthropic", state: "ready" },
  {
    id: "openai",
    label: "OpenAI",
    state: "cooldown",
    cooldownUntil: "2026-12-13T12:00:00.000Z",
  },
  { id: "opencode-go", label: "OpenCode Go", state: "unconfigured" },
];

const ladderState: AiLadderState = {
  revision: "rev-1",
  deployment: [
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    { provider: "openai", model: "gpt-6.2-sol" },
    { provider: "opencode-go", model: "deepseek-v4.1-flash" },
  ],
  saved: null,
  invalid: false,
};

function modelOption(
  provider: string,
  model: string,
  source: AiProviderModelSource,
): AiProviderModelOption {
  return { provider, model, label: model, capabilities: [], source };
}

const providerModels: Record<string, AiProviderModels> = {
  anthropic: {
    provider: "anthropic",
    models: [
      modelOption("anthropic", "claude-sonnet-5-5", "live"),
      modelOption("anthropic", "claude-opus-5-5", "live"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  openai: {
    provider: "openai",
    models: [
      modelOption("openai", "gpt-6.2-sol", "live"),
      modelOption("openai", "gpt-6-luna", "catalog"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  },
  "opencode-go": {
    provider: "opencode-go",
    models: [modelOption("opencode-go", "deepseek-v4.1-flash", "live")],
    issues: [],
    checkedAt: CHECKED_AT,
  },
};

function modelsFor(provider: string): AiProviderModels {
  const found = providerModels[provider];
  return {
    provider,
    models: found ? [...found.models] : [],
    issues: [],
    checkedAt: CHECKED_AT,
  };
}

const baseSnapshot: AiSettingsSnapshot = {
  source: "defaults",
  effective: { provider: "anthropic", model: "claude-sonnet-5-5" },
  override: null,
  ladder: ["anthropic", "openai", "opencode-go"],
  providers: ladderProviders,
  catalog: [],
  quickPicks: [],
  updatedAt: CHECKED_AT,
  ladderSettings: ladderState,
};

function snapshotFor(
  routes: readonly AiModelOverride[] | null,
  revision = "rev-2",
): AiSettingsSnapshot {
  return {
    ...baseSnapshot,
    ladderSettings: {
      revision,
      deployment: ladderState.deployment,
      saved: routes === null ? null : [...routes],
      invalid: false,
    },
  };
}

function createClient(overrides: Partial<AiLadderClient> = {}) {
  const save = vi.fn(async (input: AiLadderWrite) => snapshotFor(input.routes));
  const models = vi.fn(async (provider: string) => modelsFor(provider));
  const refreshModels = vi.fn(async (provider: string) => modelsFor(provider));
  const client: AiLadderClient = { save, models, refreshModels, ...overrides };
  return { client, save, models, refreshModels };
}

function renderEditor(props: Partial<FallbackLadderEditorProps> = {}) {
  return render(() => (
    <FallbackLadderEditor
      state={ladderState}
      providers={ladderProviders}
      activeOverride={null}
      {...props}
    />
  ));
}

function rows(): HTMLElement[] {
  return screen.getAllByRole("listitem") as HTMLElement[];
}

function normalizeProviderKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function rowFor(provider: string): HTMLElement {
  const needle = normalizeProviderKey(provider);
  const row = rows().find((item) =>
    normalizeProviderKey(item.textContent ?? "").includes(needle),
  );
  if (!row) {
    throw new Error(`No ladder row rendered for provider ${provider}`);
  }
  return row;
}

async function openModelSelect(user: ReturnType<typeof userEvent.setup>, provider: string) {
  await user.click(within(rowFor(provider)).getByRole("combobox", { name: /model for/i }));
  return screen.findByRole("listbox");
}

async function editModel(
  user: ReturnType<typeof userEvent.setup>,
  provider: string,
  model: string,
): Promise<void> {
  await openModelSelect(user, provider);
  const option = await screen.findByRole("option", { name: new RegExp(model, "i") });
  await user.click(option);
}

describe("FallbackLadderEditor rendering", () => {
  it("seeds the draft from the saved routes, marks row one as Default, and reports provider statuses", () => {
    const { unmount } = renderEditor({
      state: {
        ...ladderState,
        saved: [
          { provider: "openai", model: "gpt-6-luna" },
          { provider: "anthropic", model: "claude-opus-5-5" },
        ],
      },
    });

    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent(/openai/i);
    expect(rows()[0]).toHaveTextContent(/gpt-6-luna/);
    expect(within(rows()[0]!).getByText("Default")).toBeInTheDocument();
    expect(rows()[1]).toHaveTextContent(/anthropic/i);
    expect(rows()[1]).toHaveTextContent(/claude-opus-5-5/);
    expect(within(rows()[1]!).queryByText("Default")).not.toBeInTheDocument();

    expect(within(rowFor("OpenAI")).getByText(/cooldown/i)).toBeInTheDocument();
    expect(screen.queryByText("OpenCode Go")).not.toBeInTheDocument();
    unmount();
    renderEditor();
    expect(within(rowFor("OpenCode Go")).getByText(/unconfigured|not configured/i)).toBeInTheDocument();
  });

  it("falls back to the deployment routes when no Ladder Override is saved", () => {
    renderEditor();
    expect(rows()).toHaveLength(3);
    expect(rows().map((row) => row.textContent ?? "")).toEqual([
      expect.stringMatching(/anthropic/i),
      expect.stringMatching(/openai/i),
      expect.stringMatching(/opencode/i),
    ]);
    expect(rows()[0]).toHaveTextContent(/claude-sonnet-5-5/);
  });

  it("banners the active Model Override pin and the deployment drift warning", () => {
    const { unmount } = renderEditor({
      activeOverride: { provider: "openai", model: "gpt-6.2-sol" },
    });
    expect(screen.getByText(/chat is pinned to/i)).toBeInTheDocument();
    expect(screen.getByText(/clear the model override to use this ladder/i)).toBeInTheDocument();
    unmount();

    renderEditor({
      state: {
        ...ladderState,
        invalid: true,
        saved: [{ provider: "legacy-vendor", model: "gpt-6-luna" }],
      },
    });
    expect(screen.getByText(/no longer valid|deployment policy|drift/i)).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent(/legacy-vendor/);
  });
});

describe("FallbackLadderEditor discovery", () => {
  it("never calls the models client on mount, discovers lazily once per provider, and refreshes per provider", async () => {
    const user = userEvent.setup();
    const { client, models, refreshModels } = createClient();
    renderEditor({ client });

    expect(models).not.toHaveBeenCalled();
    expect(refreshModels).not.toHaveBeenCalled();

    within(rowFor("anthropic")).getByRole("combobox", { name: "Model for Anthropic" }).focus();
    expect(models).toHaveBeenCalledTimes(1);
    await openModelSelect(user, "anthropic");
    await screen.findByRole("option", { name: /claude-opus-5-5/i });
    expect(models).toHaveBeenCalledTimes(1);
    expect(models.mock.calls[0]![0]).toBe("anthropic");

    await user.keyboard("{Escape}");
    await openModelSelect(user, "anthropic");
    await waitFor(() => expect(screen.getByRole("listbox")).toBeInTheDocument());
    expect(models).toHaveBeenCalledTimes(1);

    const openAiRow = rowFor("openai");
    await user.click(within(openAiRow).getByRole("button", { name: /refresh models/i }));
    await waitFor(() => expect(refreshModels).toHaveBeenCalledTimes(1));
    expect(refreshModels.mock.calls[0]![0]).toBe("openai");
    expect(models).toHaveBeenCalledTimes(1);
  });

  it("exposes a separate accessible refresh action for each provider", () => {
    const { client } = createClient();
    renderEditor({ client });

    expect(
      screen.getByRole("button", { name: "Refresh models for Anthropic" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh models for OpenAI" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh models" })).not.toBeInTheDocument();
  });

  it("keeps the refreshed options when an older discovery request completes late", async () => {
    const user = userEvent.setup();
    let finish!: (models: AiProviderModels) => void;
    const models = vi.fn<AiLadderClient["models"]>(() =>
      new Promise<AiProviderModels>((resolve) => { finish = resolve; }),
    );
    const { client, refreshModels } = createClient({ models });
    renderEditor({ client });

    const row = rowFor("anthropic");
    const select = within(row).getByRole("combobox", { name: "Model for Anthropic" });
    select.focus();
    await user.click(within(row).getByRole("button", { name: "Refresh models for Anthropic" }));
    expect(refreshModels).toHaveBeenCalledTimes(1);
    expect(models.mock.calls[0]?.[1]?.aborted).toBe(true);
    finish({ ...modelsFor("anthropic"), models: [] });

    await openModelSelect(user, "anthropic");
    expect(await screen.findByRole("option", { name: /claude-opus-5-5/i })).toBeInTheDocument();
    expect(rowFor("anthropic")).toBe(row);
    expect(select).toHaveTextContent("claude-sonnet-5-5");
  });

  it("shows source badges for Live, Cached, Catalog, and Saved models", async () => {
    const user = userEvent.setup();
    const { client } = createClient({
      models: vi.fn(async () => ({
        provider: "anthropic",
        models: [
          modelOption("anthropic", "claude-opus-5-5", "live"),
          modelOption("anthropic", "claude-sonnet-5-5", "stale"),
          modelOption("anthropic", "claude-haiku-5-5", "catalog"),
        ],
        issues: [],
        checkedAt: CHECKED_AT,
      })),
    });
    const savedState: AiLadderState = {
      ...ladderState,
      saved: [{ provider: "anthropic", model: "claude-saved-5" }],
    };
    renderEditor({ client, state: savedState });

    expect(within(rowFor("anthropic")).getByText("Saved")).toBeInTheDocument();
    await openModelSelect(user, "anthropic");
    await screen.findByRole("option", { name: /claude-opus-5-5/i });
    expect(screen.getAllByText("Live").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Cached").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Catalog").length).toBeGreaterThan(0);
    expect(rowFor("anthropic")).toHaveTextContent(/claude-saved-5/);
  });

  it.each([
    ["unconfigured", /not configured|unconfigured|credential|api key/i],
    ["unauthorized", /unauthori[sz]ed|credential|sign in/i],
    ["unsupported", /does not support|not supported|unsupported/i],
    ["rate_limited", /rate.?limit/i],
    ["timeout", /tim(e|ed)? ?out/i],
    ["unavailable", /unavailable|temporarily/i],
  ] as const)("surfaces the sanitized %s discovery issue and keeps the selected model", async (issue, message) => {
    const user = userEvent.setup();
    const { client } = createClient({
      models: vi.fn(async () => ({
        provider: "anthropic",
        models: [modelOption("anthropic", "claude-opus-5-5", "catalog")],
        issues: [issue],
        checkedAt: CHECKED_AT,
      })),
    });
    renderEditor({
      client,
      state: {
        ...ladderState,
        saved: [{ provider: "anthropic", model: "claude-saved-5" }],
      },
    });

    await openModelSelect(user, "anthropic");
    await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument());
    expect(rowFor("anthropic")).toHaveTextContent(/claude-saved-5/);
    expect(screen.queryByText(/SECRET|stack|https?:\/\//i)).not.toBeInTheDocument();
  });
});

describe("FallbackLadderEditor reordering", () => {
  it("moves the Default badge with row one and disables move buttons at the boundaries", async () => {
    const user = userEvent.setup();
    renderEditor({ client: createClient().client });

    expect(within(rowFor("anthropic")).getByRole("button", { name: /move .* up/i })).toBeDisabled();
    expect(within(rowFor("opencode-go")).getByRole("button", { name: /move .* down/i })).toBeDisabled();

    const row = rowFor("anthropic");
    await user.click(within(row).getByRole("button", { name: /move .* down/i }));

    expect(rows()[0]).toHaveTextContent(/openai/i);
    expect(rows()[1]).toBe(row);
    expect(within(rows()[0]!).getByText("Default")).toBeInTheDocument();
    expect(within(rows()[1]!).queryByText("Default")).not.toBeInTheDocument();
    expect(screen.getByText(/moved anthropic to position 2 of 3/i)).toBeInTheDocument();
  });

  it("reorders by keyboard, announces the new position, and keeps focus on the moved row", async () => {
    const user = userEvent.setup();
    renderEditor({ client: createClient().client });

    const moveUp = within(rowFor("openai")).getByRole("button", { name: /move .* up/i });
    moveUp.focus();
    expect(moveUp).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(rows()[0]).toHaveTextContent(/openai/i);
    const announcement = screen.getByText(/moved openai to position 1 of 3/i);
    expect(announcement.closest('[aria-live="polite"]')).not.toBeNull();
    const moveDown = within(rowFor("openai")).getByRole("button", { name: /move .* down/i });
    expect(moveDown).toBeEnabled();
    expect(document.activeElement).toBe(moveDown);
  });
});

describe("FallbackLadderEditor remove and restore", () => {
  it("removes a provider row, disables removal of the final row, and restores deployment providers", async () => {
    const user = userEvent.setup();
    const { client } = createClient();
    renderEditor({ client });

    await user.click(within(rowFor("openai")).getByRole("button", { name: /remove/i }));
    expect(rows()).toHaveLength(2);
    expect(screen.getByText(/add back to ladder/i)).toBeInTheDocument();

    const stripLabel = screen.getByText(/add back to ladder/i);
    const strip = (stripLabel.closest("section,div,aside") ??
      stripLabel.parentElement) as HTMLElement | null;
    if (strip === null) {
      throw new Error("No add-back-to-ladder strip rendered");
    }
    await user.click(within(strip).getByRole("button", { name: /openai/i }));

    expect(rows()).toHaveLength(3);
    expect(rowFor("openai")).toHaveTextContent(/gpt-6\.2-sol/);
  });

  it("disables removal when only one route remains", () => {
    renderEditor({
      client: createClient().client,
      state: {
        ...ladderState,
        saved: [{ provider: "anthropic", model: "claude-sonnet-5-5" }],
      },
    });

    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]!).getByRole("button", { name: /remove/i })).toBeDisabled();
  });

  it("marks an unsaved non-deployment route visually with a dashed unsaved state and tooltip instead of an extra text row", async () => {
    const user = userEvent.setup();
    const { client } = createClient();
    renderEditor({
      client,
      state: {
        revision: "rev-1",
        deployment: [
          { provider: "anthropic", model: "claude-sonnet-5-5" },
          { provider: "openai", model: "gpt-6.2-sol" },
        ],
        saved: [{ provider: "anthropic", model: "claude-sonnet-5-5" }],
        invalid: false,
      },
    });

    await user.click(screen.getByRole("button", { name: "Add OpenAI" }));

    const openAiRow = rowFor("openai");
    expect(openAiRow).toHaveTextContent(/gpt-6\.2-sol/);
    expect(openAiRow.dataset.unsaved).toBeUndefined();
    expect(
      within(openAiRow).queryByText("Provider status is advisory for this unsaved route."),
    ).not.toBeInTheDocument();

    await editModel(user, "openai", "gpt-6-luna");
    const editedRow = rowFor("openai");
    expect(editedRow.dataset.unsaved).toBe("true");
    expect(editedRow.className).toMatch(/\bborder-dashed\b/);
    expect(
      within(editedRow).queryByText("Provider status is advisory for this unsaved route."),
    ).not.toBeInTheDocument();
    expect(
      within(editedRow).getByTitle("Provider status is advisory for this unsaved route."),
    ).toBeInTheDocument();
  });
});

describe("FallbackLadderEditor saving", () => {
  it("saves the edited routes with the expected revision and reports the new snapshot", async () => {
    const user = userEvent.setup();
    const { client, save } = createClient();
    const onSaved = vi.fn();
    renderEditor({ client, onSaved });

    expect(screen.getByRole("button", { name: "Save ladder" })).toBeDisabled();

    await editModel(user, "anthropic", "claude-opus-5-5");
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const expectedRoutes: AiModelOverride[] = [
      { provider: "anthropic", model: "claude-opus-5-5" },
      { provider: "openai", model: "gpt-6.2-sol" },
      { provider: "opencode-go", model: "deepseek-v4.1-flash" },
    ];
    expect(save.mock.calls[0]![0]).toEqual({ expectedRevision: "rev-1", routes: expectedRoutes });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(snapshotFor(expectedRoutes)));
  });

  it("discards a dirty draft back to the latest server state", async () => {
    const user = userEvent.setup();
    const { client } = createClient();
    renderEditor({ client });

    await editModel(user, "anthropic", "claude-opus-5-5");
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);

    await user.click(screen.getByRole("button", { name: "Discard changes" }));

    expect(rowFor("anthropic")).toHaveTextContent(/claude-sonnet-5-5/);
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeDisabled();
  });

  it("resets to deployment defaults with a null routes payload", async () => {
    const user = userEvent.setup();
    const { client, save } = createClient();
    renderEditor({
      client,
      state: {
        ...ladderState,
        saved: [{ provider: "openai", model: "gpt-6-luna" }],
      },
    });

    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toEqual({ expectedRevision: "rev-1", routes: null });
  });

  it("retains the dirty draft on a 409 conflict, focuses the alert, and rebases the revision on review", async () => {
    const user = userEvent.setup();
    const [state, setState] = createSignal<AiLadderState>(ladderState);
    const save = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("Ladder revision conflict."), { status: 409 }))
      .mockResolvedValueOnce(snapshotFor([{ provider: "anthropic", model: "claude-opus-5-5" }]));
    const client = createClient({ save }).client;
    const onReload = vi.fn();
    render(() => (
      <FallbackLadderEditor
        state={state()}
        providers={ladderProviders}
        activeOverride={null}
        client={client}
        onReload={onReload}
      />
    ));

    await editModel(user, "anthropic", "claude-opus-5-5");
    await user.click(screen.getByRole("button", { name: "Save ladder" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/conflict|changed|reload|review/i);
    expect(alert === document.activeElement || alert.contains(document.activeElement)).toBe(true);
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);

    setState({ ...ladderState, revision: "rev-2" });
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);

    const reviewButtons = screen.getAllByRole("button", {
      name: /review|rebase|use latest|reload/i,
    });
    expect(reviewButtons.length).toBeGreaterThan(0);
    await user.click(reviewButtons[0]!);
    expect(onReload).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).toEqual({
      expectedRevision: "rev-2",
      routes: [
        { provider: "anthropic", model: "claude-opus-5-5" },
        { provider: "openai", model: "gpt-6.2-sol" },
        { provider: "opencode-go", model: "deepseek-v4.1-flash" },
      ],
    });
  });

  it("adopts the latest server routes cleanly when a clean draft hits a 409 conflict on Reset to defaults", async () => {
    const user = userEvent.setup();
    const initialState: AiLadderState = {
      ...ladderState,
      revision: "rev-1",
      saved: [{ provider: "openai", model: "gpt-6-luna" }],
    };
    const latestRoutes: AiModelOverride[] = [
      { provider: "anthropic", model: "claude-opus-5-5" },
      { provider: "openai", model: "gpt-6.2-sol" },
    ];
    const [state, setState] = createSignal<AiLadderState>(initialState);
    const save = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("Ladder revision conflict."), { status: 409 }))
      .mockResolvedValueOnce(snapshotFor(null, "rev-3"));
    const client = createClient({ save }).client;
    const onReload = vi.fn();
    render(() => (
      <FallbackLadderEditor
        state={state()}
        providers={ladderProviders}
        activeOverride={null}
        client={client}
        onReload={onReload}
      />
    ));

    expect(screen.getByRole("button", { name: "Save ladder" })).toBeDisabled();
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent(/gpt-6-luna/);

    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/conflict|changed|reload|review/i);
    expect(onReload).toHaveBeenCalledTimes(1);

    setState({ ...ladderState, revision: "rev-2", saved: latestRoutes });
    const useLatestButton = screen.getByRole("button", { name: "Use latest revision" });
    await user.click(useLatestButton);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent(/anthropic/i);
    expect(rows()[0]).toHaveTextContent(/claude-opus-5-5/);
    expect(rows()[1]).toHaveTextContent(/openai/i);
    expect(rows()[1]).toHaveTextContent(/gpt-6\.2-sol/);
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).toEqual({ expectedRevision: "rev-2", routes: null });
  });

  it("retains the dirty draft and focuses the alert on a 400 validation error", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockRejectedValue(Object.assign(new Error("Invalid ladder."), { status: 400 }));
    const client = createClient({ save }).client;
    renderEditor({ client });

    await editModel(user, "anthropic", "claude-opus-5-5");
    await user.click(screen.getByRole("button", { name: "Save ladder" }));

    const alert = await screen.findByRole("alert");
    expect(alert === document.activeElement || alert.contains(document.activeElement)).toBe(true);
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);
  });

  it("shows the reload/review action on a same-revision 400 validation error, invokes onReload, and preserves the dirty draft", async () => {
    const user = userEvent.setup();
    const [state, setState] = createSignal<AiLadderState>(ladderState);
    const save = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("Invalid ladder."), { status: 400 }))
      .mockResolvedValueOnce(snapshotFor([{ provider: "anthropic", model: "claude-opus-5-5" }], "rev-3"));
    const client = createClient({ save }).client;
    let reloadCount = 0;
    const onReload = vi.fn(async () => {
      reloadCount += 1;
      if (reloadCount === 2) {
        setState({ ...ladderState, revision: "rev-2" });
      }
    });

    render(() => (
      <FallbackLadderEditor
        state={state()}
        providers={ladderProviders}
        activeOverride={null}
        client={client}
        onReload={onReload}
      />
    ));

    await editModel(user, "anthropic", "claude-opus-5-5");
    await user.click(screen.getByRole("button", { name: "Save ladder" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/could not be saved|eligible/i);
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);

    // Same revision (rev-1): recovery button must still be visible and enabled
    const reloadButton = screen.getByRole("button", { name: /reload and review latest/i });
    expect(reloadButton).toBeEnabled();

    // First reload stays on rev-1: invokes onReload and preserves the dirty draft
    await user.click(reloadButton);
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);

    // Second reload delivers rev-2: rebases baseRevision while preserving dirty draft and clearing alert
    await user.click(screen.getByRole("button", { name: /reload and review latest/i }));
    expect(onReload).toHaveBeenCalledTimes(2);
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Saving again uses the rebased rev-2 revision with the preserved dirty draft
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).toEqual({
      expectedRevision: "rev-2",
      routes: [
        { provider: "anthropic", model: "claude-opus-5-5" },
        { provider: "openai", model: "gpt-6.2-sol" },
        { provider: "opencode-go", model: "deepseek-v4.1-flash" },
      ],
    });
  });
});

describe("FallbackLadderEditor read-only mode", () => {
  it("renders ordered routes and statuses without mutation controls or discovery calls", () => {
    renderEditor({
      state: {
        ...ladderState,
        saved: [
          { provider: "openai", model: "gpt-6.2-sol" },
          { provider: "anthropic", model: "claude-sonnet-5-5" },
        ],
      },
    });

    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent(/openai/i);
    expect(rows()[1]).toHaveTextContent(/anthropic/i);
    expect(screen.queryByRole("button", { name: "Save ladder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset to defaults" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /move .* (up|down)/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /refresh models/i })).not.toBeInTheDocument();
  });
});

describe("FallbackLadderEditor accessibility", () => {
  it("passes axe in editable mode", async () => {
    const { container } = renderEditor({ client: createClient().client });
    expect(await axe(container)).toHaveNoViolations();
  });

  it("passes axe in read-only mode", async () => {
    const { container } = renderEditor({
      state: {
        ...ladderState,
        saved: [{ provider: "anthropic", model: "claude-sonnet-5-5" }],
      },
    });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("FallbackLadderEditor shared models", () => {
  const shared = (): AiModelsController => ({
    entry: (provider) => ({ result: modelsFor(provider), loading: false, refreshing: false, failed: false }),
    ensure: vi.fn(), refresh: vi.fn(async () => {}), setEnabled: vi.fn(async () => true),
    pending: () => false, error: () => undefined,
  });
  const ladderClient = (): AiLadderClient => ({
    save: vi.fn(async () => snapshotFor(null)),
    models: vi.fn(async (provider) => modelsFor(provider)),
    refreshModels: vi.fn(async (provider) => modelsFor(provider)),
  });
  const setup = (disabled: AiModelOverride[], state: AiLadderState = ladderState) => {
    const client = ladderClient();
    const models = shared();
    render(() => (
      <FallbackLadderEditor state={state} providers={ladderProviders} activeOverride={null}
        client={client} models={models} disabled={disabled} />
    ));
    return { client, models, user: userEvent.setup() };
  };

  it("reads and refreshes through the shared cache and hides Disabled Models", async () => {
    const { client, models, user } = setup([{ provider: "anthropic", model: "claude-opus-5-5" }]);
    await user.click(screen.getByRole("button", { name: "Refresh models for Anthropic" }));
    expect(models.refresh).toHaveBeenCalledWith("anthropic");
    await user.click(screen.getByRole("combobox", { name: /Model for Anthropic/ }));
    expect(await screen.findByRole("option", { name: /claude-sonnet-5-5/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /claude-opus-5-5/ })).not.toBeInTheDocument();
    expect(client.models).not.toHaveBeenCalled();
    expect(client.refreshModels).not.toHaveBeenCalled();
  });

  it("adds a provider back with its first enabled model", async () => {
    const { client, user } = setup([{ provider: "openai", model: "gpt-6.2-sol" }]);
    await user.click(screen.getByRole("button", { name: "Remove OpenAI" }));
    await user.click(screen.getByRole("button", { name: "Add OpenAI" }));
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    expect(vi.mocked(client.save).mock.calls[0]?.[0].routes).toContainEqual({ provider: "openai", model: "gpt-6-luna" });
  });

  it("explains why a provider without enabled models cannot be added", async () => {
    const { user } = setup([{ provider: "opencode-go", model: "deepseek-v4.1-flash" }]);
    await user.click(screen.getByRole("button", { name: "Remove OpenCode Go" }));
    const add = screen.getByRole("button", { name: "Add OpenCode Go" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription("OpenCode Go has no enabled models. Enable one in Models first.");
  });

  it("preserves a valid saved model not returned by shared discovery with its Saved badge across draft edits", async () => {
    const { user } = setup([], {
      ...ladderState,
      invalid: false,
      saved: [
        { provider: "anthropic", model: "claude-legacy" },
        { provider: "openai", model: "gpt-6.2-sol" },
      ],
    });

    await openModelSelect(user, "anthropic");
    const savedOption = await screen.findByRole("option", { name: /claude-legacy/ });
    expect(within(savedOption).getByText("Saved")).toBeInTheDocument();

    await user.click(await screen.findByRole("option", { name: /claude-opus-5-5/ }));
    expect(rowFor("anthropic")).toHaveTextContent(/claude-opus-5-5/);

    await openModelSelect(user, "anthropic");
    const retainedOption = await screen.findByRole("option", { name: /claude-legacy/ });
    expect(within(retainedOption).getByText("Saved")).toBeInTheDocument();

    await user.click(retainedOption);
    expect(rowFor("anthropic")).toHaveTextContent(/claude-legacy/);
  });

  it("does not synthesize a Saved option in shared discovery when the saved ladder is invalid", async () => {
    const { user } = setup([], {
      ...ladderState,
      invalid: true,
      saved: [
        { provider: "anthropic", model: "claude-legacy" },
        { provider: "openai", model: "gpt-6.2-sol" },
      ],
    });

    await openModelSelect(user, "anthropic");
    const currentOption = await screen.findByRole("option", { name: /claude-legacy/ });
    expect(within(currentOption).queryByText("Saved")).not.toBeInTheDocument();

    await user.click(await screen.findByRole("option", { name: /claude-opus-5-5/ }));
    await openModelSelect(user, "anthropic");
    expect(await screen.findByRole("option", { name: /claude-opus-5-5/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /claude-legacy/ })).not.toBeInTheDocument();
  });

  it("replays an in-flight dropdown discovery through client.models when shared discovery returns 404", async () => {
    let rejectList!: (error: unknown) => void;
    const list = vi.fn<AiModelsClient["list"]>(
      () => new Promise<AiProviderModels>((_resolve, reject) => { rejectList = reject; }),
    );
    const modelsClient: AiModelsClient = {
      list,
      refresh: vi.fn(async (provider) => modelsFor(provider)),
      setEnabled: vi.fn(async () => baseSnapshot),
    };
    const client = ladderClient();
    const user = userEvent.setup();

    render(() => {
      const models = createModelsController({
        client: () => modelsClient,
        snapshot: () => baseSnapshot,
        begin: () => 0,
        commit: () => {},
        settled: () => {},
      });
      return (
        <FallbackLadderEditor
          state={ladderState}
          providers={ladderProviders}
          activeOverride={null}
          client={client}
          models={models}
        />
      );
    });

    const listbox = await openModelSelect(user, "anthropic");
    expect(list).toHaveBeenCalledTimes(1);
    expect(client.models).not.toHaveBeenCalled();
    expect(within(listbox).queryByRole("option", { name: /claude-opus-5-5/i })).not.toBeInTheDocument();

    rejectList(Object.assign(new Error("Not found"), { status: 404 }));

    await waitFor(() =>
      expect(client.models).toHaveBeenCalledWith("anthropic", expect.any(AbortSignal)),
    );
    expect(client.models).toHaveBeenCalledTimes(1);
    expect(await within(listbox).findByRole("option", { name: /claude-opus-5-5/i })).toBeInTheDocument();
  });

  it("replays refresh through client.refreshModels and falls back standalone when shared refresh returns 404", async () => {
    let rejectRefresh!: (error: unknown) => void;
    const refresh = vi.fn<AiModelsClient["refresh"]>(
      () => new Promise<AiProviderModels>((_resolve, reject) => { rejectRefresh = reject; }),
    );
    const modelsClient: AiModelsClient = {
      list: vi.fn(async (provider) => modelsFor(provider)),
      refresh,
      setEnabled: vi.fn(async () => baseSnapshot),
    };
    const client = ladderClient();
    const user = userEvent.setup();

    render(() => {
      const models = createModelsController({
        client: () => modelsClient,
        snapshot: () => baseSnapshot,
        begin: () => 0,
        commit: () => {},
        settled: () => {},
      });
      return (
        <FallbackLadderEditor
          state={ladderState}
          providers={ladderProviders}
          activeOverride={null}
          client={client}
          models={models}
        />
      );
    });

    await user.click(screen.getByRole("button", { name: "Refresh models for Anthropic" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(client.refreshModels).not.toHaveBeenCalled();

    rejectRefresh(Object.assign(new Error("Not found"), { status: 404 }));

    await waitFor(() =>
      expect(client.refreshModels).toHaveBeenCalledWith("anthropic", expect.any(AbortSignal)),
    );
    expect(client.refreshModels).toHaveBeenCalledTimes(1);
    expect(client.models).not.toHaveBeenCalled();

    const listbox = await openModelSelect(user, "anthropic");
    expect(await within(listbox).findByRole("option", { name: /claude-opus-5-5/i })).toBeInTheDocument();
    expect(client.models).not.toHaveBeenCalled();
  });
});

describe("FallbackLadderEditor repeated providers", () => {
  const repeatedRoutes: AiModelOverride[] = [
    { provider: "openai", model: "gpt-6.2-sol" },
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    { provider: "openai", model: "gpt-6-luna" },
  ];

  const repeatedState: AiLadderState = {
    ...ladderState,
    deployment: repeatedRoutes,
    saved: repeatedRoutes,
  };

  const stepStatuses = [
    {
      provider: "openai",
      model: "gpt-6.2-sol",
      state: "cooldown" as const,
      cooldownUntil: "2026-12-13T12:00:00.000Z",
    },
    { provider: "anthropic", model: "claude-sonnet-5-5", state: "ready" as const },
    { provider: "openai", model: "gpt-6-luna", state: "ready" as const },
  ];

  const repeatedOpenAiModels = (): AiProviderModels => ({
    provider: "openai",
    models: [
      modelOption("openai", "gpt-6.2-sol", "live"),
      modelOption("openai", "gpt-6-luna", "catalog"),
      modelOption("openai", "gpt-6-astra", "live"),
    ],
    issues: [],
    checkedAt: CHECKED_AT,
  });

  const repeatedClient = (overrides: Partial<AiLadderClient> = {}) =>
    createClient({
      models: vi.fn(async (provider: string) =>
        provider === "openai" ? repeatedOpenAiModels() : modelsFor(provider),
      ),
      refreshModels: vi.fn(async (provider: string) =>
        provider === "openai" ? repeatedOpenAiModels() : modelsFor(provider),
      ),
      ...overrides,
    });

  it("shows per-step status, unique labels for repeated steps, and the cooldown hint", () => {
    const { client } = repeatedClient();
    renderEditor({
      state: repeatedState,
      client,
      routes: stepStatuses,
    } as Partial<FallbackLadderEditorProps>);

    const items = rows();
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/cooldown/i);
    expect(items[2]).toHaveTextContent(/ready/i);

    expect(screen.getByRole("button", { name: "Move OpenAI gpt-6.2-sol down" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move OpenAI gpt-6-luna up" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove OpenAI gpt-6-luna" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move Anthropic up" })).toBeInTheDocument();

    expect(
      screen.getByText("Steps on the same provider may share a cooldown, depending on the deployment."),
    ).toBeInTheDocument();
  });

  it("hides the cooldown hint when no provider repeats", () => {
    const { client } = createClient();
    renderEditor({ client });

    expect(
      screen.queryByText("Steps on the same provider may share a cooldown, depending on the deployment."),
    ).not.toBeInTheDocument();
  });

  it("moves and removes one step, announces changes, focuses Add fallback step after removal, saves plain routes, and preserves DOM row identity", async () => {
    const user = userEvent.setup();
    const { client, save } = repeatedClient();
    const [state, setState] = createSignal<AiLadderState>(repeatedState);
    const onSaved = (snap: AiSettingsSnapshot) => {
      if (snap.ladderSettings) setState(snap.ladderSettings);
    };

    render(() => (
      <FallbackLadderEditor
        state={state()}
        providers={ladderProviders}
        activeOverride={null}
        client={client}
        onSaved={onSaved}
      />
    ));

    const initialThirdRow = rows()[2]!;
    await user.click(screen.getByRole("button", { name: "Move OpenAI gpt-6-luna up" }));

    expect(rows()[1]).toBe(initialThirdRow);
    expect(screen.getByText(/moved openai gpt-6-luna to position 2 of 3/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove OpenAI gpt-6.2-sol" }));

    expect(rows()).toHaveLength(2);
    expect(screen.getByText(/removed openai gpt-6\.2-sol/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add fallback step" })).toHaveFocus();

    const survivingRow = rows()[0]!;
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    const savedRoutes = save.mock.calls[0]![0].routes;
    expect(savedRoutes).toEqual([
      { provider: "openai", model: "gpt-6-luna" },
      { provider: "anthropic", model: "claude-sonnet-5-5" },
    ]);
    for (const route of savedRoutes ?? []) {
      expect(Object.keys(route).sort()).toEqual(["model", "provider"]);
    }

    await waitFor(() => expect(rows()[0]).toBe(survivingRow));
  });

  it("offers only unused models for a repeated provider and keeps the DOM row element when its model changes", async () => {
    const user = userEvent.setup();
    const { client } = repeatedClient();
    renderEditor({ state: repeatedState, client });

    const lunaRow = rows()[2]!;
    await user.click(within(lunaRow).getByRole("combobox", { name: /model for/i }));
    const listbox = await screen.findByRole("listbox");

    expect(within(listbox).queryByRole("option", { name: /gpt-6\.2-sol/i })).not.toBeInTheDocument();
    const astraOption = await within(listbox).findByRole("option", { name: /gpt-6-astra/i });
    await user.click(astraOption);

    expect(rows()[2]).toBe(lunaRow);
    expect(lunaRow).toHaveTextContent(/gpt-6-astra/);
  });
});

describe("FallbackLadderEditor add step form", () => {
  it("adds a second step for a provider with accessible focus management and saves it", async () => {
    const user = userEvent.setup();
    const { client, models, save } = createClient();
    const { container } = renderEditor({ client });

    const toggle = screen.getByRole("button", { name: "Add fallback step" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const providerSelect = screen.getByRole("combobox", { name: "Provider" });
    expect(providerSelect).toHaveFocus();

    await waitFor(() => expect(models).toHaveBeenCalledWith("anthropic", expect.any(AbortSignal)));
    expect(models).toHaveBeenCalledTimes(1);

    const modelSelect = screen.getByRole("combobox", { name: "Model" });
    await waitFor(() => expect(modelSelect).toHaveTextContent("claude-opus-5-5"));

    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByRole("button", { name: "Add step" }));

    expect(screen.getByText("Added Anthropic claude-opus-5-5 at position 4 of 4")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Provider" })).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();

    expect(rows()).toHaveLength(4);
    expect(rows()[3]).toHaveTextContent(/anthropic/i);
    expect(rows()[3]).toHaveTextContent(/claude-opus-5-5/);

    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0].routes).toEqual([
      { provider: "anthropic", model: "claude-sonnet-5-5" },
      { provider: "openai", model: "gpt-6.2-sol" },
      { provider: "opencode-go", model: "deepseek-v4.1-flash" },
      { provider: "anthropic", model: "claude-opus-5-5" },
    ]);
  });

  it("explains an exhausted provider and cancels without changing rows", async () => {
    const user = userEvent.setup();
    const { client } = createClient();
    renderEditor({ client });

    const toggle = screen.getByRole("button", { name: "Add fallback step" });
    await user.click(toggle);

    const providerSelect = screen.getByRole("combobox", { name: "Provider" });
    await user.click(providerSelect);
    await user.click(await screen.findByRole("option", { name: /OpenCode Go/i }));

    expect(
      await screen.findByText("Every enabled OpenCode Go model is already on the ladder. Enable another in Models first."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add step" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(rows()).toHaveLength(3);
    expect(toggle).toHaveFocus();
  });

  it("recovers from failed discovery with Refresh models", async () => {
    const user = userEvent.setup();
    const models = vi.fn<AiLadderClient["models"]>(async () => {
      throw new Error("discovery failed");
    });
    const refreshModels = vi.fn<AiLadderClient["refreshModels"]>(async (provider) =>
      modelsFor(provider),
    );
    const { client } = createClient({ models, refreshModels });
    renderEditor({ client });

    await user.click(screen.getByRole("button", { name: "Add fallback step" }));
    await waitFor(() => expect(models).toHaveBeenCalledTimes(1));

    const refreshButton = await screen.findByRole("button", { name: "Refresh models" });
    await user.click(refreshButton);

    await waitFor(() => expect(refreshModels).toHaveBeenCalledWith("anthropic", expect.any(AbortSignal)));
    const modelSelect = screen.getByRole("combobox", { name: "Model" });
    await waitFor(() => expect(modelSelect).toHaveTextContent("claude-opus-5-5"));
  });

  it("stops at the server's step limit", () => {
    expect(MAX_LADDER_ROUTES).toBe(SERVER_LIMIT);

    const maxRoutes: AiModelOverride[] = Array.from({ length: SERVER_LIMIT }, (_, index) => ({
      provider: "openai",
      model: `gpt-model-${index}`,
    }));
    const { client } = createClient();
    renderEditor({
      client,
      state: {
        ...ladderState,
        deployment: maxRoutes,
        saved: maxRoutes,
      },
    });

    const toggle = screen.getByRole("button", { name: "Add fallback step" });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(`The ladder is at its limit of ${SERVER_LIMIT} steps.`);
  });

  it("blocks Add back to ladder at the 64-step limit when adding a removed provider would exceed the cap", async () => {
    const user = userEvent.setup();
    const sixtyFourOpenAi: AiModelOverride[] = Array.from({ length: SERVER_LIMIT }, (_, index) => ({
      provider: "openai",
      model: `gpt-model-${index}`,
    }));
    const { client } = createClient();
    renderEditor({
      client,
      state: {
        revision: "rev-1",
        deployment: [
          { provider: "anthropic", model: "claude-sonnet-5-5" },
          { provider: "openai", model: "gpt-model-0" },
        ],
        saved: sixtyFourOpenAi,
        invalid: false,
      },
    });

    const addBack = screen.getByRole("button", { name: "Add Anthropic" });
    expect(addBack).toBeDisabled();
    expect(addBack).toHaveAccessibleDescription(
      `The ladder is at its limit of ${SERVER_LIMIT} steps.`,
    );
    await user.click(addBack);
    expect(rows()).toHaveLength(SERVER_LIMIT);
  });

  it("only offers unused providers at 64 steps across 64 unique providers with 65 deployment providers, then disables additions at 65/65", async () => {
    const user = userEvent.setup();
    const totalProviders = SERVER_LIMIT + 1;
    const manyProviders: AiProviderStatus[] = Array.from({ length: totalProviders }, (_, index) => ({
      id: `provider-${index + 1}`,
      label: `Provider ${index + 1}`,
      state: "ready",
    }));
    const deployment: AiModelOverride[] = manyProviders.map((provider) => ({
      provider: provider.id,
      model: `${provider.id}-model-a`,
    }));
    const saved = deployment.slice(0, SERVER_LIMIT);
    const unusedProvider = manyProviders[SERVER_LIMIT]!;
    const unusedLabel = `Provider ${totalProviders}`;
    const { client } = createClient({
      models: vi.fn(async (provider: string) => ({
        provider,
        models: [
          modelOption(provider, `${provider}-model-a`, "live"),
          modelOption(provider, `${provider}-model-b`, "live"),
        ],
        issues: [],
        checkedAt: CHECKED_AT,
      })),
    });

    renderEditor({
      client,
      providers: manyProviders,
      state: {
        revision: "rev-1",
        deployment,
        saved,
        invalid: false,
      },
    });

    expect(rows()).toHaveLength(SERVER_LIMIT);
    const toggle = screen.getByRole("button", { name: "Add fallback step" });
    expect(toggle).toBeEnabled();
    const addBack = screen.getByRole("button", { name: `Add ${unusedLabel}` });
    expect(addBack).toBeEnabled();

    await user.click(toggle);
    const providerSelect = screen.getByRole("combobox", { name: "Provider" });
    await user.click(providerSelect);
    const listbox = await screen.findByRole("listbox");
    const providerOptions = within(listbox).getAllByRole("option");
    expect(providerOptions).toHaveLength(1);
    expect(providerOptions[0]).toHaveTextContent(unusedLabel);
    expect(within(listbox).queryByRole("option", { name: "Provider 1" })).not.toBeInTheDocument();

    await user.click(providerOptions[0]!);
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Model" })).toHaveTextContent(
        `${unusedProvider.id}-model-a`,
      ),
    );
    await user.click(screen.getByRole("button", { name: "Add step" }));

    expect(rows()).toHaveLength(totalProviders);
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(
      `The ladder is at its limit of ${totalProviders} steps.`,
    );
    expect(
      screen.queryByRole("button", { name: `Add ${unusedLabel}` }),
    ).not.toBeInTheDocument();
  });

  it("hides Add fallback step in read-only mode", () => {
    renderEditor();
    expect(screen.queryByRole("button", { name: "Add fallback step" })).not.toBeInTheDocument();
  });
});

function mockRowRects(items: HTMLElement[], heights: number | number[] = 52, gap = 8) {
  let cursor = 0;
  items.forEach((item, index) => {
    const rowHeight = Array.isArray(heights) ? (heights[index] ?? 52) : heights;
    const top = cursor;
    cursor += rowHeight + gap;
    vi.spyOn(item, "getBoundingClientRect").mockImplementation(() => ({
      x: 0,
      y: top,
      top,
      left: 0,
      bottom: top + rowHeight,
      right: 640,
      width: 640,
      height: rowHeight,
      toJSON: () => ({}),
    }));
  });
}

function pointerEvent(
  type: string,
  init: {
    clientY: number;
    clientX?: number;
    pointerId?: number;
    button?: number;
    buttons?: number;
    pointerType?: string;
  },
) {
  const EventCtor = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  const event = new EventCtor(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 20,
    clientY: init.clientY,
    button: init.button ?? 0,
    buttons: init.buttons ?? (type === "pointerup" ? 0 : 1),
    ...(typeof PointerEvent !== "undefined"
      ? { pointerId: init.pointerId ?? 1, isPrimary: true, pointerType: init.pointerType ?? "mouse" }
      : {}),
  });
  if (!("pointerType" in event)) {
    Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "mouse" });
  }
  if (!("pointerId" in event)) {
    Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  }
  return event;
}

describe("FallbackLadderEditor single-row controls and drag-and-drop", () => {
  it("renders ghost icon buttons for up, down, refresh, and remove plus a drag handle in editable mode", () => {
    const { unmount } = renderEditor({ client: createClient().client });
    const anthropicRow = rowFor("anthropic");

    const up = within(anthropicRow).getByRole("button", { name: "Move Anthropic up" });
    const down = within(anthropicRow).getByRole("button", { name: "Move Anthropic down" });
    const refresh = within(anthropicRow).getByRole("button", { name: "Refresh models for Anthropic" });
    const remove = within(anthropicRow).getByRole("button", { name: "Remove Anthropic" });

    for (const btn of [up, down, refresh, remove]) {
      expect(btn.textContent?.trim()).toBe("");
      expect(btn.querySelector("svg")).not.toBeNull();
      expect(btn.className).not.toMatch(/\bborder-input\b/);
    }

    expect(anthropicRow.querySelector('[data-drag-handle="true"]')).not.toBeNull();
    unmount();

    renderEditor();
    expect(rowFor("anthropic").querySelector('[data-drag-handle="true"]')).toBeNull();
  });

  it("reorders steps by dragging down via pointer events, updates Default, announces, and preserves DOM row identity", async () => {
    const { client, save } = createClient();
    renderEditor({ client });

    const initialRows = rows();
    mockRowRects(initialRows);

    const draggedRow = initialRows[0]!;
    const handle = draggedRow.querySelector<HTMLElement>('[data-drag-handle="true"]');
    expect(handle).not.toBeNull();

    // Drag row 0 (center y=26) down to row 2 (center y=146)
    handle!.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    expect(draggedRow.dataset.dragging).toBe("true");

    window.dispatchEvent(pointerEvent("pointerup", { clientY: 150 }));

    await waitFor(() => {
      expect(rows()[2]).toBe(draggedRow);
    });
    expect(rows()[0]).toHaveTextContent(/openai/i);
    expect(rows()[1]).toHaveTextContent(/opencode/i);
    expect(within(rows()[0]!).getByText("Default")).toBeInTheDocument();
    expect(within(rows()[2]!).queryByText("Default")).not.toBeInTheDocument();
    expect(screen.getByText(/moved anthropic to position 3 of 3/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeEnabled();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0].routes).toEqual([
      { provider: "openai", model: "gpt-6.2-sol" },
      { provider: "opencode-go", model: "deepseek-v4.1-flash" },
      { provider: "anthropic", model: "claude-sonnet-5-5" },
    ]);
  });

  it("reorders steps by dragging up to position 1", async () => {
    renderEditor({ client: createClient().client });
    const initialRows = rows();
    mockRowRects(initialRows);

    const thirdRow = initialRows[2]!;
    const handle = thirdRow.querySelector<HTMLElement>('[data-drag-handle="true"]')!;

    // Row 2 center is y=146; drag up to y=10 (above row 0 midpoint y=26)
    handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 146 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 10 }));
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 10 }));

    await waitFor(() => {
      expect(rows()[0]).toBe(thirdRow);
    });
    expect(within(rows()[0]!).getByText("Default")).toBeInTheDocument();
    expect(screen.getByText(/moved opencode go to position 1 of 3/i)).toBeInTheDocument();
  });

  it("cancels an active drag on Escape without changing order or dirtying the draft", () => {
    renderEditor({ client: createClient().client });
    const initialRows = rows();
    mockRowRects(initialRows);

    const firstRow = initialRows[0]!;
    const handle = firstRow.querySelector<HTMLElement>('[data-drag-handle="true"]')!;

    handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    expect(firstRow.dataset.dragging).toBe("true");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(firstRow.dataset.dragging).toBeUndefined();
    expect(rows()[0]).toBe(firstRow);
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeDisabled();
  });

  it("does not start dragging from interactive controls inside a row", () => {
    renderEditor({ client: createClient().client });
    const initialRows = rows();
    mockRowRects(initialRows);

    const firstRow = initialRows[0]!;
    const select = within(firstRow).getByRole("combobox", { name: "Model for Anthropic" });

    select.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    expect(firstRow.dataset.dragging).toBeUndefined();
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 150 }));
    expect(rows()[0]).toBe(firstRow);
  });

  it("disables dragging when only one route remains", () => {
    renderEditor({
      client: createClient().client,
      state: {
        ...ladderState,
        saved: [{ provider: "anthropic", model: "claude-sonnet-5-5" }],
      },
    });
    const initialRows = rows();
    mockRowRects(initialRows);

    const row = initialRows[0]!;
    const handle = row.querySelector<HTMLElement>('[data-drag-handle="true"]');
    expect(handle).not.toBeNull();
    handle!.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 100 }));
    expect(row.dataset.dragging).toBeUndefined();
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 100 }));
  });

  it("commits immediately without settle delay under prefers-reduced-motion", () => {
    const matchMediaSpy = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      renderEditor({ client: createClient().client });
      const initialRows = rows();
      mockRowRects(initialRows);

      const draggedRow = initialRows[0]!;
      const handle = draggedRow.querySelector<HTMLElement>('[data-drag-handle="true"]')!;
      handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
      window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
      window.dispatchEvent(pointerEvent("pointerup", { clientY: 150 }));

      // Synchronous immediate commit with no settle delay
      expect(rows()[2]).toBe(draggedRow);
      expect(draggedRow.style.transform).toBe("");
    } finally {
      matchMediaSpy.mockRestore();
    }
  });

  it("displaces variable-height sibling rows accurately during drag and settles to the exact slot", () => {
    renderEditor({ client: createClient().client });
    const initialRows = rows();
    // Row 0 = 48px (top 0..48), gap 8, Row 1 = 80px (top 56..136, mid 96), Row 2 = 60px (top 144..204, mid 174)
    mockRowRects(initialRows, [48, 80, 60], 8);

    const handle = initialRows[0]!.querySelector<HTMLElement>('[data-drag-handle="true"]')!;
    handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 24 }));
    // Move deltaY = +160 => dragCenterY = 24 + 160 = 184 > row 2 midpoint (174) => targetIndex = 2
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 184 }));

    expect(initialRows[0]!.style.transform).toMatch(/^translate3d\(0(px)?, 160px, 0(px)?\)$/);
    // Displaced siblings shift up by -(row0Height + gap) = -(48 + 8) = -56px
    expect(initialRows[1]!.style.transform).toMatch(/^translate3d\(0(px)?, -56px, 0(px)?\)$/);
    expect(initialRows[2]!.style.transform).toMatch(/^translate3d\(0(px)?, -56px, 0(px)?\)$/);

    // On pointerup, dragged row settles to +(80+8) + (60+8) = +156px
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 184 }));
    expect(initialRows[0]!.style.transform).toMatch(/^translate3d\(0(px)?, 156px, 0(px)?\)$/);
  });

  it("flushes a settling drag before saving or removing a step", async () => {
    const user = userEvent.setup();
    const { client, save } = createClient();
    const { unmount } = renderEditor({ client });
    const initialRows = rows();
    mockRowRects(initialRows);

    const firstRow = initialRows[0]!;
    const handle = firstRow.querySelector<HTMLElement>('[data-drag-handle="true"]')!;
    handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 150 }));

    // Still in settle window: clicking Save ladder immediately flushes the drop and saves the post-drag order
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0].routes).toEqual([
      { provider: "openai", model: "gpt-6.2-sol" },
      { provider: "opencode-go", model: "deepseek-v4.1-flash" },
      { provider: "anthropic", model: "claude-sonnet-5-5" },
    ]);
    unmount();

    renderEditor({ client: createClient().client });
    const secondRunRows = rows();
    mockRowRects(secondRunRows);
    const dragHandle = secondRunRows[0]!.querySelector<HTMLElement>('[data-drag-handle="true"]')!;
    dragHandle.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 150 }));

    // Removing a step during the settle window flushes the drop first and removes the requested step cleanly
    await user.click(screen.getByRole("button", { name: "Remove OpenAI" }));
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent(/opencode/i);
    expect(rows()[1]).toHaveTextContent(/anthropic/i);
  });

  it("cancels active drag on pointercancel, window blur, or mouse button release outside viewport", () => {
    renderEditor({ client: createClient().client });
    const initialRows = rows();
    mockRowRects(initialRows);

    const firstRow = initialRows[0]!;
    const handle = firstRow.querySelector<HTMLElement>('[data-drag-handle="true"]')!;

    // pointercancel
    handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    expect(firstRow.dataset.dragging).toBe("true");
    window.dispatchEvent(pointerEvent("pointercancel", { clientY: 150 }));
    expect(firstRow.dataset.dragging).toBeUndefined();

    // window blur
    handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    expect(firstRow.dataset.dragging).toBe("true");
    window.dispatchEvent(new Event("blur"));
    expect(firstRow.dataset.dragging).toBeUndefined();

    // mouse moved with primary button no longer held (buttons === 0)
    handle.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    expect(firstRow.dataset.dragging).toBe("true");
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 160, buttons: 0, pointerType: "mouse" }));
    expect(firstRow.dataset.dragging).toBeUndefined();
    expect(rows()[0]).toBe(firstRow);
  });

  it("ignores non-handle touch pointerdowns and clicks on the action button container", () => {
    renderEditor({ client: createClient().client });
    const initialRows = rows();
    mockRowRects(initialRows);

    const firstRow = initialRows[0]!;
    // Touch on row body (outside drag handle) must not start drag so mobile scroll works
    firstRow.dispatchEvent(pointerEvent("pointerdown", { clientY: 26, pointerType: "touch" }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150, pointerType: "touch" }));
    expect(firstRow.dataset.dragging).toBeUndefined();
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 150, pointerType: "touch" }));

    // Pointerdown on action buttons wrapper (e.g. falling through a disabled button) must not start drag
    const upButton = within(firstRow).getByRole("button", { name: "Move Anthropic up" });
    const actionsWrapper = upButton.parentElement!;
    actionsWrapper.dispatchEvent(pointerEvent("pointerdown", { clientY: 26 }));
    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150 }));
    expect(firstRow.dataset.dragging).toBeUndefined();
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 150 }));
  });

  it("uses a compact two-row subgrid on narrow viewports with equal-width model selects and shared tracks on wide containers", () => {
    renderEditor({ client: createClient().client });
    const list = screen.getByRole("list", { name: "Fallback routes" });
    const firstRow = rowFor("anthropic");

    const select = within(firstRow).getByRole("combobox", { name: "Model for Anthropic" });
    const refresh = within(firstRow).getByRole("button", { name: "Refresh models for Anthropic" });
    const up = within(firstRow).getByRole("button", { name: "Move Anthropic up" });
    const down = within(firstRow).getByRole("button", { name: "Move Anthropic down" });
    const remove = within(firstRow).getByRole("button", { name: "Remove Anthropic" });
    const handle = firstRow.querySelector<HTMLElement>('[data-drag-handle="true"]')!;
    const statusRegion = within(firstRow).getByRole("status");

    // Parent <ol> owns the shared column tracks so every row's dropdown has identical width
    expect(list.parentElement).toHaveClass("@container");
    expect(list).toHaveClass(
      "grid",
      "grid-cols-[minmax(0,1fr)_auto]",
      "@2xl:grid-cols-[minmax(10.5rem,17.5rem)_minmax(10.5rem,1fr)_auto_auto]",
      "@3xl:grid-cols-[minmax(13.5rem,17.5rem)_minmax(12rem,1fr)_auto_auto]",
    );
    expect(firstRow).toHaveClass("col-span-full", "grid", "grid-cols-subgrid");
    expect(handle.parentElement).not.toHaveClass("overflow-hidden");
    const nameBadgeGroup = within(firstRow).getByText("Anthropic").parentElement as HTMLElement;
    expect(nameBadgeGroup).toHaveClass("overflow-x-clip", "pr-0.5");

    // Step index indicator reflects row position (1, 2, 3)
    const stepBadges = rows().map((row) => row.querySelector('[data-step-index]')?.textContent);
    expect(stepBadges).toEqual(["1", "2", "3"]);

    // Model select sits in its own full-width subgrid column (col 1 row 2 on mobile, col 2 row 1 on @2xl)
    const selectCell = select.closest('[data-no-drag]') as HTMLElement;
    expect(selectCell).not.toBeNull();
    expect(selectCell).toHaveClass("col-start-1", "row-start-2", "@2xl:col-start-2", "@2xl:row-start-1");
    expect(selectCell).not.toContainElement(refresh);

    // Source badge and refresh sit in their own right-aligned subgrid column (col 2 row 2 on mobile, col 3 row 1 on @2xl)
    const sourceCell = refresh.closest('[data-no-drag]') as HTMLElement;
    expect(sourceCell).not.toBeNull();
    expect(sourceCell).toContainElement(refresh);
    expect(sourceCell).toHaveClass("col-start-2", "row-start-2", "@2xl:col-start-3", "@2xl:row-start-1");

    // Reorder and remove actions sit in col 2 row 1 on mobile and col 4 row 1 on @2xl
    const headerActions = up.parentElement as HTMLElement;
    expect(headerActions).toContainElement(down);
    expect(headerActions).toContainElement(remove);
    expect(headerActions).not.toContainElement(refresh);
    expect(headerActions).toHaveClass("col-start-2", "row-start-1", "@2xl:col-start-4", "@2xl:row-start-1");

    // Dense ladder controls avoid 44px mobile min-height bloat
    for (const control of [select, refresh, up, down, remove, handle]) {
      expect(control).not.toHaveClass("max-md:min-h-11");
    }

    // Status message spans full width and aligns under provider name on @2xl
    expect(statusRegion).toHaveClass("col-span-full", "@2xl:pl-7");
    expect(statusRegion).not.toHaveClass("pl-6");
  });

  it("does not capture pointer or start a row drag when pressing a portaled Select option", async () => {
    const user = userEvent.setup();
    renderEditor({ client: createClient().client });
    const initialRows = rows();
    mockRowRects(initialRows);

    const firstRow = initialRows[0]!;
    const setPointerCapture = vi.fn();
    Object.defineProperty(firstRow, "setPointerCapture", {
      value: setPointerCapture,
      configurable: true,
    });

    await openModelSelect(user, "anthropic");
    const option = await screen.findByRole("option", { name: /claude-opus-5-5/i });

    option.dispatchEvent(pointerEvent("pointerdown", { clientY: 26, pointerId: 7 }));
    expect(setPointerCapture).not.toHaveBeenCalled();

    window.dispatchEvent(pointerEvent("pointermove", { clientY: 150, pointerId: 7 }));
    expect(firstRow.dataset.dragging).toBeUndefined();
    window.dispatchEvent(pointerEvent("pointerup", { clientY: 150, pointerId: 7 }));

    await user.click(option);
    await waitFor(() =>
      expect(within(firstRow).getByRole("combobox", { name: /model for/i })).toHaveAttribute(
        "data-value",
        "claude-opus-5-5",
      ),
    );
  });
});
