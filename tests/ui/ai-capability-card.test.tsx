import { cleanup, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot, createSignal, Show } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  capabilityState,
  type AiCapabilitiesClient,
  type AiCapabilityState,
  type AiSettingsSnapshot,
} from "../../src/chat/index.js";
import { AiCapabilityCard, type AiCapabilityCardProps } from "../../src/ui/ai/ai-capability-card.js";
import { AiSettingsPanel } from "../../src/ui/ai/ai-settings-panel.js";
import { createAiSettings, type AiSettingsController } from "../../src/ui/ai/create-ai-settings.js";
import { requiresReindex, sharesEveryStep, withFirstStep } from "../../src/ui/ai/embedding-ladder.js";
import { isAiSettingsSnapshot } from "../../src/ui/ai/validate-snapshot.js";
import { PelenApiProvider } from "../../src/ui/api/pelen-api.js";
import { ChatSettingsPanel } from "../../src/ui/chat/chat-settings-panel.js";
import { PelenUiProvider } from "../../src/ui/i18n/index.js";
import { VoiceSettingsCard } from "../../src/ui/voice/voice-settings-card.js";
import { defaultsSnapshot } from "./fixtures/ai-settings.js";
import { CAPABILITIES, capabilityServer, SETTINGS, type CapabilityServer } from "./helpers/capability-server.js";

const embedding: AiCapabilityState = {
  editable: true,
  effective: { provider: "lmstudio", model: "qwen-embed" },
  effectiveStatus: { state: "ready" },
  override: null,
  providers: [
    { id: "lmstudio", kind: "openai-compatible", state: "ready" },
    { id: "openai", kind: "openai", state: "unconfigured" },
  ],
  catalog: [
    { provider: "lmstudio", model: "qwen-embed", label: "Qwen Embed", capabilities: [], loaded: true, space: "qwen-embed", dimensions: 4096 },
    { provider: "lmstudio", model: "nomic-embed", label: "Nomic Embed", capabilities: [], loaded: false, space: "nomic-embed", dimensions: 768 },
    { provider: "openai", model: "text-embedding-x", label: "Embedding X", capabilities: [], space: "text-embedding-x" },
  ],
  routes: [{ provider: "lmstudio", model: "qwen-embed", state: "ready" }],
  ladder: {
    revision: "e1",
    deployment: [{ provider: "lmstudio", model: "qwen-embed" }],
    saved: null,
    invalid: false,
  },
};
const withEmbedding: AiSettingsSnapshot = { ...defaultsSnapshot, capabilities: { embedding } };

const withImage: AiSettingsSnapshot = {
  ...defaultsSnapshot,
  capabilities: {
    image: {
      ...embedding,
      effective: { provider: "lmstudio", model: "paint" },
      catalog: ["paint", "other-paint"].map((model) => ({
        provider: "lmstudio", model, label: model === "paint" ? "Paint" : "Other Paint", capabilities: [],
      })),
      routes: [{ provider: "lmstudio", model: "paint", state: "ready" }],
      ladder: { revision: "i1", deployment: [{ provider: "lmstudio", model: "paint" }], saved: null, invalid: false },
    },
  },
};

const radio = (name: RegExp) => screen.getByRole("radio", { name });

/** Holds the first request that matches `call` until `release()`; the server has already applied it. */
function lateAnswer(server: CapabilityServer, call: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const applied = new Promise<void>((resolve) => {
    server.intercept(async (current, body) => {
      if (current !== call) return undefined;
      server.intercept(undefined);
      const [method, path] = call.split(" ") as [string, string];
      const answer = await server.fetch(path, { method, ...(body ? { body, headers: { "content-type": "application/json" } } : {}) });
      const text = await answer.text();
      resolve();
      await gate;
      return new Response(text, { status: answer.status, headers: { "content-type": "application/json" } });
    });
  });
  return { applied, release };
}

const putLadder = (server: CapabilityServer, capability: string, expectedRevision: string, routes: object[]) =>
  server.fetch(CAPABILITIES, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ capability, expectedRevision, routes }),
  });

describe("AiCapabilityCard", () => {
  it("shares one initial request between all cards of a controller", async () => {
    const server = capabilityServer();
    render(() => {
      const settings = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
      return (
        <>
          <AiCapabilityCard capability="chat" controller={settings} />
          <AiCapabilityCard capability="embedding" controller={settings} />
          <AiCapabilityCard capability="image" controller={settings} />
          <AiCapabilityCard capability="transcription" controller={settings} />
        </>
      );
    });
    expect(await screen.findByText("alpha / embed-small")).toBeInTheDocument();
    expect(server.count(`GET ${SETTINGS}`)).toBe(1);
    expect(server.count(`GET ${CAPABILITIES}`)).toBe(0);
  });

  it("does not repeat the request of an owner who loads the controller", async () => {
    const server = capabilityServer();
    render(() => {
      const settings = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
      const view = <AiCapabilityCard capability="image" controller={settings} />;
      void settings.refresh();
      return view;
    });
    expect(await screen.findByText("alpha / paint-1")).toBeInTheDocument();
    expect(server.count(`GET ${SETTINGS}`)).toBe(1);
  });

  it("gives the cards unique accessible names and has no accessibility violations", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const { container } = render(() => (
      <main>
        <h1>Settings</h1>
        <h2>Models</h2>
        <AiSettingsPanel
          endpoint={SETTINGS}
          fetch={server.fetch}
          capabilities={["chat", "embedding", "image", "transcription"]}
          capabilityCards={{
            chat: { ladderDefaultOpen: true },
            embedding: { ladderDefaultOpen: true },
          }}
        />
      </main>
    ));
    await screen.findByRole("heading", { name: "Embedding model" });
    await user.click(screen.getByRole("button", { name: "Image fallback ladder" }));
    await user.click(screen.getByRole("button", { name: "Transcription fallback ladder" }));

    for (const name of ["Provider", "Embedding model sources", "Image model sources", "Transcription model sources"]) {
      expect(screen.getAllByRole("tablist", { name })).toHaveLength(1);
    }
    for (const name of ["Fallback routes", "Embedding fallback routes", "Image fallback routes", "Transcription fallback routes"]) {
      expect(screen.getAllByRole("list", { name })).toHaveLength(1);
    }
    for (const name of [
      "Save ladder", "Save embedding ladder", "Save image ladder", "Save transcription ladder",
      "Reset to defaults", "Reset embedding ladder to defaults",
      "Add fallback step", "Add embedding fallback step",
      "Save Override", "Save embedding model", "Save image model", "Save transcription model",
    ]) {
      expect(screen.getAllByRole("button", { name })).toHaveLength(1);
    }
    expect(await axe(container)).toHaveNoViolations();
  });

  it("writes a picked image model to the first ladder step", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const onSaved = vi.fn();
    render(() => <AiCapabilityCard capability="image" endpoint={SETTINGS} fetch={server.fetch} onSaved={onSaved} />);
    await screen.findByText("alpha / paint-1");
    expect(screen.getByRole("button", { name: "Save image model" })).toBeDisabled();

    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));

    expect(await screen.findByText("beta / sketch-1")).toBeInTheDocument();
    expect(screen.getByText("Saved ladder")).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledOnce();
    const saved = onSaved.mock.calls[0]![0] as AiSettingsSnapshot;
    expect(saved.capabilities?.image?.ladder?.saved).toEqual([{ provider: "beta", model: "sketch-1" }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the other ladder steps when a pick becomes the first one", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    await server.fetch(CAPABILITIES, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        capability: "image",
        expectedRevision: "0",
        routes: [{ provider: "alpha", model: "paint-1" }, { provider: "beta", model: "sketch-1" }],
      }),
    });
    const onSaved = vi.fn();
    render(() => <AiCapabilityCard capability="image" endpoint={SETTINGS} fetch={server.fetch} onSaved={onSaved} />);
    await screen.findByText("alpha / paint-1");
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    await screen.findByText("beta / sketch-1");
    expect((onSaved.mock.calls[0]![0] as AiSettingsSnapshot).capabilities?.image?.ladder?.saved).toEqual([
      { provider: "beta", model: "sketch-1" },
      { provider: "alpha", model: "paint-1" },
    ]);
  });

  it("asks before a new Embedding Space replaces the ladder", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} />);
    await screen.findByText("alpha / embed-small");
    const save = screen.getByRole("button", { name: "Save embedding model" });

    await user.click(radio(/Large/));
    await user.click(save);
    const dialog = await screen.findByRole("dialog", { name: "Re-index required" });
    expect(dialog).toHaveTextContent("Large uses a different Embedding Space");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(server.count(`PUT ${CAPABILITIES}`)).toBe(0);
    // The page becomes accessible again once the dialog is gone, and the choice is kept.
    await waitFor(() => expect(radio(/Large/)).toHaveAttribute("aria-checked", "true"));

    await user.click(save);
    await user.click(await screen.findByRole("button", { name: "Replace ladder" }));
    expect(await screen.findByText("alpha / embed-large")).toBeInTheDocument();
    expect(server.count(`PUT ${CAPABILITIES}`)).toBe(1);
  });

  it("does not ask for a model in the same Embedding Space", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} />);
    await screen.findByText("alpha / embed-small");
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Small Q8/));
    await user.click(screen.getByRole("button", { name: "Save embedding model" }));
    expect(await screen.findByText("beta / embed-small-q8")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("also asks when the ladder reset returns to another Embedding Space", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    await server.fetch(CAPABILITIES, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "embedding", expectedRevision: "0", routes: [{ provider: "alpha", model: "embed-large" }] }),
    });
    render(() => <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} ladderDefaultOpen />);
    await screen.findByText("alpha / embed-large");
    const reset = screen.getByRole("button", { name: "Reset embedding ladder to defaults" });
    await user.click(reset);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(server.count(`PUT ${CAPABILITIES}`)).toBe(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(reset);
    await user.click(await screen.findByRole("button", { name: "Replace ladder" }));
    expect(await screen.findByText("alpha / embed-small")).toBeInTheDocument();
  });

  it("explains a rejected ladder and a conflict", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} />);
    await screen.findByText("alpha / embed-small");
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Small Q8/));
    const save = screen.getByRole("button", { name: "Save embedding model" });

    server.intercept((call) => (call.startsWith("PUT") ? new Response("sk-secret", { status: 400 }) : undefined));
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("same Embedding Space");
    expect(document.body).not.toHaveTextContent("sk-secret");

    server.intercept((call) => (call.startsWith("PUT") ? new Response("{}", { status: 409 }) : undefined));
    await user.click(save);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The saved ladder changed"));
    await waitFor(() => expect(server.count(`GET ${SETTINGS}`)).toBe(2));

    server.intercept(undefined);
    await user.click(save);
    expect(await screen.findByText("beta / embed-small-q8")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("marks local models that are not loaded, also after a refresh", async () => {
    const user = userEvent.setup();
    const capabilities: AiCapabilitiesClient = {
      save: vi.fn(),
      models: vi.fn(),
      refreshModels: vi.fn(async (capability, provider) => ({
        capability,
        provider,
        models: [
          { provider, model: "nomic-embed", label: "Nomic Embed", capabilities: [], source: "live" as const, loaded: true },
          { provider, model: "new-embed", label: "New Embed", capabilities: [], source: "live" as const, loaded: false },
          { provider, model: "other-embed", label: "Other Embed", capabilities: [], source: "live" as const },
        ],
        issues: [],
        checkedAt: "2026-12-30T10:00:00.000Z",
      })),
    };
    const client = { get: vi.fn(async () => withEmbedding), save: vi.fn(), reset: vi.fn(), capabilities };
    render(() => <AiCapabilityCard capability="embedding" client={client} />);
    await screen.findByText("lmstudio / qwen-embed");
    expect(radio(/Nomic Embed/)).toHaveTextContent("Not loaded");
    expect(radio(/Qwen Embed/)).not.toHaveTextContent("Not loaded");
    expect(radio(/Qwen Embed/)).toHaveTextContent("4096 dimensions");

    await user.click(screen.getByRole("button", { name: "Refresh embedding models from lmstudio" }));
    expect(await screen.findByRole("radio", { name: /New Embed/ })).toHaveTextContent("Not loaded");
    expect(radio(/Nomic Embed/)).not.toHaveTextContent("Not loaded");
    // A server that does not report the state must not look like an unloaded model.
    expect(radio(/Other Embed/)).not.toHaveTextContent("Not loaded");
  });

  it("does not mark a local provider as ready when its active embedding model is not loaded", async () => {
    const user = userEvent.setup();
    const unloadedEmbedding: AiSettingsSnapshot = {
      ...defaultsSnapshot,
      capabilities: {
        embedding: {
          editable: true,
          effective: null,
          override: null,
          providers: [
            { id: "lmstudio", kind: "openai-compatible", state: "ready", loaded: false },
            { id: "opencode-go", kind: "opencode-go", state: "ready" },
          ],
          catalog: [
            {
              provider: "lmstudio",
              model: "text-embedding-qwen3-embedding-8b",
              label: "Qwen3 Embedding 8B",
              capabilities: [],
              loaded: false,
              space: "text-embedding-qwen3-embedding-8b",
              dimensions: 4096,
            },
            {
              provider: "opencode-go",
              model: "qwen3-embedding-8b",
              label: "Qwen3 Embedding 8B",
              capabilities: [],
              space: "qwen3-embedding-8b",
              dimensions: 4096,
            },
          ],
          routes: [{ provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b", state: "ready", loaded: false }],
          ladder: {
            revision: "e2",
            deployment: [{ provider: "lmstudio", model: "text-embedding-qwen3-embedding-8b" }],
            saved: null,
            invalid: false,
          },
        },
      },
    };
    expect(isAiSettingsSnapshot(unloadedEmbedding)).toBe(true);
    const capabilities: AiCapabilitiesClient = {
      save: vi.fn(),
      models: vi.fn(),
      refreshModels: vi.fn(async (capability, provider) => ({
        capability,
        provider,
        models: [
          {
            provider,
            model: "text-embedding-qwen3-embedding-8b",
            label: "Qwen3 Embedding 8B",
            capabilities: [],
            source: "live" as const,
            loaded: true,
          },
        ],
        issues: [],
        checkedAt: "2026-12-30T10:05:00.000Z",
      })),
    };
    const client = { get: vi.fn(async () => unloadedEmbedding), save: vi.fn(), reset: vi.fn(), capabilities };
    render(() => <AiCapabilityCard capability="embedding" client={client} ladderDefaultOpen />);

    expect(await screen.findByText("No ready embedding route")).toBeInTheDocument();
    const providerList = screen.getByRole("list", { name: "Embedding provider status" });
    const [lmRow, goRow] = within(providerList).getAllByRole("listitem");
    expect(lmRow).toHaveTextContent("Not loaded");
    expect(lmRow).not.toHaveTextContent("ready");
    expect(goRow).toHaveTextContent("ready");

    const ladderList = screen.getByRole("list", { name: "Embedding fallback routes" });
    expect(ladderList).toHaveTextContent("Not loaded");
    expect(ladderList).not.toHaveTextContent("ready");

    // Refreshing lmstudio once the model is loaded flips the provider badge back to ready.
    await user.click(screen.getByRole("button", { name: "Refresh embedding models from lmstudio" }));
    await waitFor(() => expect(lmRow).toHaveTextContent("ready"));
    expect(lmRow).not.toHaveTextContent("Not loaded");
  });

  it("keeps a picked model when another tab changed the ladder", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => <AiCapabilityCard capability="image" endpoint={SETTINGS} fetch={server.fetch} />);
    await screen.findByText("alpha / paint-1");
    await putLadder(server, "image", "0", [{ provider: "alpha", model: "paint-1" }]);
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    const save = screen.getByRole("button", { name: "Save image model" });
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("The saved ladder changed");
    await waitFor(() => expect(server.count(`GET ${SETTINGS}`)).toBe(2));
    await screen.findByText("Saved ladder");
    expect(radio(/Sketch/)).toHaveAttribute("aria-checked", "true");
    await user.click(save);
    expect(await screen.findByText("beta / sketch-1")).toBeInTheDocument();
    expect(save).toBeDisabled();
  });

  it("brings a save that outlives its card into the shared controller", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    let settings!: AiSettingsController;
    const [shown, setShown] = createSignal(true);
    render(() => {
      settings = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
      return <Show when={shown()}><AiCapabilityCard capability="image" controller={settings} ladderDefaultOpen /></Show>;
    });
    await screen.findByText("alpha / paint-1");
    const effective = () => capabilityState(settings.snapshot()!, "image")!.effective;

    let late = lateAnswer(server, `PUT ${CAPABILITIES}`);
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    await late.applied;
    setShown(false);
    late.release();
    await waitFor(() => expect(effective()).toEqual({ provider: "beta", model: "sketch-1" }));

    // The ladder editor of the card behaves the same.
    setShown(true);
    late = lateAnswer(server, `PUT ${CAPABILITIES}`);
    await user.click(await screen.findByRole("button", { name: "Reset image ladder to defaults" }));
    await late.applied;
    setShown(false);
    late.release();
    await waitFor(() => expect(effective()).toEqual({ provider: "alpha", model: "paint-1" }));
  });

  it("does not bring back a disabled model from an earlier refresh", async () => {
    const user = userEvent.setup();
    const [snapshot, setSnapshot] = createSignal(withEmbedding);
    const other = { provider: "lmstudio", model: "nomic-embed", label: "Nomic Embed", capabilities: [], source: "live" as const };
    const capabilities: AiCapabilitiesClient = {
      save: vi.fn(),
      models: vi.fn(),
      refreshModels: async (capability, provider) => ({
        capability, provider, models: [other], issues: [], checkedAt: "2026-12-30T10:00:00.000Z",
      }),
    };
    const client = { get: vi.fn(), save: vi.fn(), reset: vi.fn(), capabilities };
    render(() => <AiCapabilityCard capability="embedding" snapshot={snapshot()} client={client} ladderDefaultOpen />);
    await user.click(screen.getByRole("button", { name: "Refresh embedding models from lmstudio" }));
    await waitFor(() => expect(radio(/Nomic Embed/)).not.toHaveTextContent("Not loaded"));
    setSnapshot({
      ...withEmbedding,
      modelSettings: { editable: true, disabled: [{ provider: "lmstudio", model: "nomic-embed" }], inUse: [] },
      capabilities: { embedding: { ...embedding, catalog: embedding.catalog.filter((row) => row.model !== "nomic-embed") } },
    });
    expect(screen.queryByRole("radio", { name: /Nomic Embed/ })).not.toBeInTheDocument();
    expect(radio(/Qwen Embed/)).toBeInTheDocument();
    // The ladder does not offer it either.
    await user.click(screen.getByRole("button", { name: "Add embedding fallback step" }));
    expect(screen.getByRole("button", { name: "Add step" })).toBeDisabled();
  });

  it("keeps its controller when an unrelated prop changes", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const [count, setCount] = createSignal(1);
    render(() => (
      <AiSettingsPanel
        endpoint={SETTINGS}
        fetch={server.fetch}
        capabilities={["image"]}
        sections={{ modelManager: false }}
        capabilityCards={{ image: { endpoint: SETTINGS, fetch: server.fetch, title: `Images ${count()}` } }}
      />
    ));
    await screen.findByRole("heading", { name: "Images 1" });
    await screen.findByText("alpha / paint-1");
    const before = server.count(`GET ${SETTINGS}`);
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    setCount(2);
    await screen.findByRole("heading", { name: "Images 2" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(server.count(`GET ${SETTINGS}`)).toBe(before);
    expect(radio(/Sketch/)).toHaveAttribute("aria-checked", "true");
  });

  it("reports nothing when the host of a controlled panel saves nothing", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(() => (
      <AiSettingsPanel snapshot={defaultsSnapshot} capabilities={["chat"]} capabilityCards={{ chat: { onSaved } }} />
    ));
    const model = defaultsSnapshot.catalog.at(-1)!;
    await user.click(screen.getByRole("button", { name: new RegExp(model.model) }));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("leaves conflict recovery of a controlled snapshot to the host", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const load = async () => (await (await server.fetch(SETTINGS)).json()) as AiSettingsSnapshot;
    const [snapshot, setSnapshot] = createSignal(await load());
    const get = vi.fn(load);
    const client = createRoot((dispose) => {
      const { capabilities } = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
      onTestFinished(dispose);
      return { get, save: vi.fn(), reset: vi.fn(), capabilities };
    });
    const onReload = vi.fn(async () => { setSnapshot(await load()); });
    render(() => (
      <AiCapabilityCard capability="image" snapshot={snapshot()} client={client} onSaved={setSnapshot} onReload={onReload} />
    ));
    await putLadder(server, "image", "0", [{ provider: "alpha", model: "paint-1" }]);
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    await screen.findByRole("alert");
    await screen.findByText("Saved ladder");
    expect(onReload).toHaveBeenCalledOnce();
    expect(get).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    expect(await screen.findByText("beta / sketch-1")).toBeInTheDocument();
  });

  it("starts fresh when it shows another capability", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const [capability, setCapability] = createSignal<"embedding" | "image">("embedding");
    render(() => <AiCapabilityCard capability={capability()} endpoint={SETTINGS} fetch={server.fetch} />);
    await screen.findByText("alpha / embed-small");
    const late = lateAnswer(server, `PUT ${CAPABILITIES}`);
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Small Q8/));
    await user.click(screen.getByRole("button", { name: "Save embedding model" }));
    await late.applied;
    setCapability("image");
    await user.click(await screen.findByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    const save = screen.getByRole("button", { name: "Save image model" });
    expect(save).toBeEnabled();
    late.release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(radio(/Sketch/)).toHaveAttribute("aria-checked", "true");
    await user.click(save);
    expect(await screen.findByText("beta / sketch-1")).toBeInTheDocument();
  });

  it("keeps drafts, dialogs and running saves when only another spread prop changes", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    await putLadder(server, "embedding", "0", [{ provider: "alpha", model: "embed-small" }, { provider: "beta", model: "embed-small-q8" }]);
    const onSaved = vi.fn();
    const [config, setConfig] = createSignal<AiCapabilityCardProps>({
      capability: "embedding", endpoint: SETTINGS, fetch: server.fetch, ladderDefaultOpen: true, title: "One", onSaved,
    });
    const retitle = async (title: string) => {
      setConfig((current) => ({ ...current, title }));
      await waitFor(() => expect(screen.getByText(title)).toBeInTheDocument());
    };
    render(() => <AiCapabilityCard {...config()} />);
    await screen.findByText("alpha / embed-small");
    const steps = () => within(screen.getByRole("list", { name: "Embedding fallback routes" })).getAllByRole("listitem");
    await user.click(screen.getByRole("button", { name: "Remove beta" }));
    await retitle("Two");
    expect(steps()).toHaveLength(1);

    await user.click(radio(/Large/));
    await user.click(screen.getByRole("button", { name: "Save embedding model" }));
    await screen.findByRole("dialog");
    await retitle("Three");
    const late = lateAnswer(server, `PUT ${CAPABILITIES}`);
    await user.click(screen.getByRole("button", { name: "Replace ladder" }));
    await late.applied;
    await retitle("Four");
    late.release();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(await screen.findByText("alpha / embed-large")).toBeInTheDocument();
  });

  it("does not carry a pick or a search to another controller or capability", async () => {
    const user = userEvent.setup();
    const servers = [capabilityServer(), capabilityServer()];
    const [target, setTarget] = createSignal(0);
    const [capability, setCapability] = createSignal<"embedding" | "image">("image");
    render(() => {
      const controllers = servers.map((server) => createAiSettings({ endpoint: SETTINGS, fetch: server.fetch }));
      return <AiCapabilityCard capability={capability()} controller={controllers[target()]!} />;
    });
    await screen.findByText("alpha / paint-1");
    await user.type(screen.getByRole("textbox", { name: "Search image models" }), "sketch");
    await user.click(await screen.findByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    setTarget(1);
    await waitFor(() => expect(servers[1]!.count(`GET ${SETTINGS}`)).toBe(1));
    await screen.findByText("alpha / paint-1");
    expect(screen.getByRole("button", { name: "Save image model" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Search image models" })).toHaveValue("");
    await user.type(screen.getByRole("textbox", { name: "Search image models" }), "paint");
    setCapability("embedding");
    expect(await screen.findByRole("radio", { name: /Large/ })).toBeInTheDocument();
  });

  it("does not carry a chat pick or search to another loaded controller", async () => {
    const user = userEvent.setup();
    const [target, setTarget] = createSignal(0);
    const [title, setTitle] = createSignal("Chat");
    const servers = [capabilityServer(), capabilityServer()];
    render(() => {
      const controllers = servers.map((server) => createAiSettings({ endpoint: SETTINGS, fetch: server.fetch }));
      for (const controller of controllers) void controller.refresh();
      return <AiCapabilityCard capability="chat" title={title()} controller={controllers[target()]!} />;
    });
    const search = await screen.findByRole("textbox", { name: "Search models" });
    await waitFor(() => expect(servers[1]!.count(`GET ${SETTINGS}`)).toBe(1));
    await user.type(search, "a");
    await user.click(screen.getAllByRole("button", { pressed: false })[0]!);
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();
    setTitle("Chat model");
    expect(screen.getByRole("textbox", { name: "Search models" })).toBe(search);
    expect(screen.getByRole("button", { name: "Save Override" })).toBeEnabled();
    setTarget(1);
    expect(await screen.findByRole("textbox", { name: "Search models" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save Override" })).toBeDisabled();
  });

  it("keeps the message of a failed save when only another spread prop changes", async () => {
    const user = userEvent.setup();
    const client = {
      get: vi.fn(), save: vi.fn(), reset: vi.fn(),
      capabilities: { save: vi.fn(() => Promise.reject(new Error("offline"))), models: vi.fn(), refreshModels: vi.fn() },
    };
    const [config, setConfig] = createSignal<AiCapabilityCardProps>({ capability: "image", snapshot: withImage, client });
    render(() => <AiCapabilityCard {...config()} />);
    await user.click(radio(/Other Paint/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    const alert = await screen.findByRole("alert");
    setConfig({ ...config(), title: "Pictures" });
    expect(screen.getByText("Pictures")).toBeInTheDocument();
    expect(alert).toBeInTheDocument();
    setConfig({ ...config(), snapshot: { ...withImage } });
    expect(alert).not.toBeInTheDocument();
  });

  it("cannot save a pick that was disabled in the meantime", async () => {
    const user = userEvent.setup();
    const [snapshot, setSnapshot] = createSignal(withEmbedding);
    const client = {
      get: vi.fn(), save: vi.fn(), reset: vi.fn(),
      capabilities: { save: vi.fn(), models: vi.fn(), refreshModels: vi.fn() },
    };
    render(() => <AiCapabilityCard capability="embedding" snapshot={snapshot()} client={client} />);
    await user.click(radio(/Nomic Embed/));
    expect(screen.getByRole("button", { name: "Save embedding model" })).toBeEnabled();
    setSnapshot({
      ...withEmbedding,
      capabilities: { embedding: { ...embedding, catalog: embedding.catalog.filter((row) => row.model !== "nomic-embed") } },
    });
    expect(screen.getByRole("button", { name: "Save embedding model" })).toBeDisabled();
    expect(radio(/Qwen Embed/)).toHaveAttribute("aria-checked", "true");
    setSnapshot(withEmbedding);
    expect(radio(/Nomic Embed/)).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: "Save embedding model" })).toBeDisabled();
  });

  it("names providers like the rest of the settings", async () => {
    const named = { ...withEmbedding, providers: [{ id: "lmstudio", label: "LM Studio", state: "ready" as const }] };
    render(() => <AiCapabilityCard capability="embedding" snapshot={named} />);
    expect(within(screen.getByRole("list", { name: "Embedding provider status" })).getByText("LM Studio")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "LM Studio" })).toBeInTheDocument();
    cleanup();
    // The server may leave out the status of a provider that only a route or a model names.
    const unlisted = { ...embedding, providers: embedding.providers.filter(({ id }) => id !== "lmstudio") };
    render(() => <AiCapabilityCard capability="embedding" snapshot={{ ...named, capabilities: { embedding: unlisted } }} />);
    expect(screen.getByRole("tab", { name: "LM Studio" })).toBeInTheDocument();
  });

  it("reloads a controlled snapshot only through its host", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const snapshot = (await (await server.fetch(SETTINGS)).json()) as AiSettingsSnapshot;
    const conflict = () => Promise.reject(Object.assign(new Error("conflict"), { status: 409 }));
    const image = { endpoint: SETTINGS, fetch: server.fetch, ladderDefaultOpen: true };
    const reloadButton = () => screen.findByRole("button", { name: "Reload and review latest" });
    await putLadder(server, "image", "0", [{ provider: "beta", model: "sketch-1" }]);

    const alone = render(() => <AiCapabilityCard capability="image" snapshot={snapshot} {...image} />);
    await user.click(screen.getByRole("button", { name: "Reset image ladder to defaults" }));
    expect(await reloadButton()).toBeDisabled();
    alone.unmount();

    // A controlled panel refreshes through its own callback, for shared cards and for cards with a target.
    for (const capability of ["image", "chat"] as const) {
      const onRefresh = vi.fn();
      const panel = render(() => (
        <AiSettingsPanel
          snapshot={snapshot} onRefresh={onRefresh} capabilities={[capability]} sections={{ modelManager: false, providers: false }}
          ladderClient={{ save: conflict, models: vi.fn(), refreshModels: vi.fn() }}
          capabilityCards={{ image, chat: { ladderDefaultOpen: true } }}
        />
      ));
      await user.click(screen.getByRole("button", {
        name: capability === "chat" ? "Reset to defaults" : "Reset image ladder to defaults",
      }));
      const button = await reloadButton();
      const before = onRefresh.mock.calls.length;
      await user.click(button);
      expect(onRefresh).toHaveBeenCalledTimes(before + 1);
      panel.unmount();
    }
    render(() => (
      <AiSettingsPanel
        snapshot={snapshot} capabilities={["chat"]} capabilityCards={{ chat: { ladderDefaultOpen: true } }}
        sections={{ modelManager: false, providers: false }}
        ladderClient={{ save: conflict, models: vi.fn(), refreshModels: vi.fn() }}
      />
    ));
    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    expect(await reloadButton()).toBeDisabled();
  });

  it("survives a reload of the host that fails", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const snapshot = (await (await server.fetch(SETTINGS)).json()) as AiSettingsSnapshot;
    const onReload = vi.fn(() => Promise.reject(new Error("offline")));
    const rejected = vi.fn();
    process.on("unhandledRejection", rejected);
    onTestFinished(() => { process.off("unhandledRejection", rejected); });
    render(() => (
      <AiCapabilityCard capability="image" snapshot={snapshot} endpoint={SETTINGS} fetch={server.fetch} onReload={onReload} />
    ));
    await putLadder(server, "image", "0", [{ provider: "alpha", model: "paint-1" }]);
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The saved ladder changed");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(onReload).toHaveBeenCalledOnce();
    expect(rejected).not.toHaveBeenCalled();
  });

  it("brings a chat ladder save that outlives its card into the shared controller", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    let settings!: AiSettingsController;
    const [shown, setShown] = createSignal(true);
    render(() => {
      settings = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
      return <Show when={shown()}><AiCapabilityCard capability="chat" controller={settings} ladderDefaultOpen /></Show>;
    });
    await user.click(await screen.findByRole("button", { name: "Move beta up" }));
    const late = lateAnswer(server, `PUT ${SETTINGS}/ladder`);
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await late.applied;
    setShown(false);
    late.release();
    await waitFor(() => expect(settings.snapshot()!.ladderSettings!.saved?.[0]?.provider).toBe("beta"));
  });

  it("offers a transcription refresh only while the server lists models", async () => {
    for (const transcription of [true, false]) {
      const server = capabilityServer({ capabilities: transcription ? { transcription } : { image: true } });
      const { unmount } = render(() => (
        <AiCapabilityCard capability="transcription" endpoint={SETTINGS} fetch={server.fetch} />
      ));
      await screen.findByText("alpha / hear-1");
      expect(screen.queryAllByRole("button", { name: /^Refresh transcription models/ })).toHaveLength(transcription ? 1 : 0);
      unmount();
    }
  });

  it("moves focus to the new route after the ladder was replaced", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} />);
    await screen.findByText("alpha / embed-small");
    await user.click(radio(/Large/));
    await user.click(screen.getByRole("button", { name: "Save embedding model" }));
    await user.click(await screen.findByRole("button", { name: "Replace ladder" }));
    await screen.findByText("alpha / embed-large");
    await waitFor(() => expect(document.activeElement).toHaveTextContent("alpha / embed-large"));
    expect(document.activeElement).not.toBe(document.body);
  });

  it("answers an open confirmation with no when the card goes away", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const [shown, setShown] = createSignal(true);
    render(() => (
      <Show when={shown()}>
        <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} ladderDefaultOpen />
      </Show>
    ));
    await screen.findByText("alpha / embed-small");
    await user.click(radio(/Large/));
    await user.click(screen.getByRole("button", { name: "Save embedding model" }));
    await screen.findByRole("dialog");
    setShown(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(server.count(`PUT ${CAPABILITIES}`)).toBe(0);
  });

  it("pauses the collapsed ladder while a model is pinned", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => {
      const settings = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
      return (
        <>
          <section aria-label="chat card"><AiCapabilityCard capability="chat" controller={settings} /></section>
          <section aria-label="voice card"><AiCapabilityCard capability="transcription" controller={settings} /></section>
        </>
      );
    });
    const chat = within(await screen.findByRole("region", { name: "chat card" }));
    const voice = within(screen.getByRole("region", { name: "voice card" }));
    const trigger = await chat.findByRole("button", { name: "Fallback ladder" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveAccessibleDescription("alpha → beta");

    await user.click(chat.getByRole("button", { name: /chat-b/ }));
    await user.click(chat.getByRole("button", { name: "Save Override" }));
    await waitFor(() => expect(trigger).toHaveAccessibleDescription("Paused while a model is pinned"));
    expect(chat.getByText("beta / chat-b")).toBeInTheDocument();

    const voiceTrigger = voice.getByRole("button", { name: "Transcription fallback ladder" });
    expect(voiceTrigger).toHaveAccessibleDescription("alpha/hear-1 → beta/listen-1");
    await user.click(voice.getByRole("tab", { name: "beta" }));
    await user.click(voice.getByRole("radio", { name: /Listen/ }));
    await user.click(voice.getByRole("button", { name: "Save transcription model" }));
    await waitFor(() => expect(voiceTrigger).toHaveAccessibleDescription("Paused while a model is pinned"));
    await user.click(voiceTrigger);
    expect(voice.getByText(/Transcription is pinned to listen-1/)).toBeInTheDocument();
    await user.click(voice.getByRole("button", { name: "Reset transcription model to defaults" }));
    await waitFor(() => expect(voiceTrigger).toHaveAccessibleDescription("alpha/hear-1 → beta/listen-1"));

    await user.click(chat.getByRole("button", { name: "Reset to Defaults" }));
    await waitFor(() => expect(trigger).toHaveAccessibleDescription("alpha → beta"));
  });

  it("keeps an unsaved chat ladder draft when the embedding ladder is saved", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => (
      <AiSettingsPanel
        endpoint={SETTINGS}
        fetch={server.fetch}
        capabilities={["chat", "embedding"]}
        capabilityCards={{ chat: { ladderDefaultOpen: true }, embedding: { ladderDefaultOpen: true } }}
      />
    ));
    const chatSteps = within(await screen.findByRole("list", { name: "Fallback routes" }));
    await user.click(chatSteps.getByRole("button", { name: "Remove alpha" }));
    expect(chatSteps.getAllByRole("listitem")).toHaveLength(1);

    const group = within(screen.getByRole("group", { name: "Embedding fallback ladder" }));
    await user.click(group.getByRole("button", { name: "Add embedding fallback step" }));
    const add = within(group.getByRole("group", { name: "Add embedding fallback step" }));
    await user.click(add.getByRole("combobox", { name: "Provider" }));
    await user.click(await screen.findByRole("option", { name: "beta" }));
    await waitFor(() => expect(add.getByRole("combobox", { name: "Model" })).toHaveTextContent("Small Q8"));
    await user.click(add.getByRole("button", { name: "Add step" }));
    await user.click(group.getByRole("button", { name: "Save embedding ladder" }));

    await waitFor(() => expect(server.count(`PUT ${CAPABILITIES}`)).toBe(1));
    await waitFor(() => expect(group.getByRole("button", { name: "Save embedding ladder" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Embedding fallback ladder" }))
      .toHaveAccessibleDescription("alpha/embed-small → beta/embed-small-q8");
    expect(chatSteps.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeEnabled();
    expect(server.count(`PUT ${SETTINGS}/ladder`)).toBe(0);
  });

  it("keeps a ladder draft while the section is collapsed", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => <AiCapabilityCard capability="chat" endpoint={SETTINGS} fetch={server.fetch} ladderDefaultOpen />);
    await user.click(await screen.findByRole("button", { name: "Remove alpha" }));
    const trigger = screen.getByRole("button", { name: "Fallback ladder" });
    await user.click(trigger);
    expect(screen.queryByRole("button", { name: "Save ladder" })).not.toBeInTheDocument();
    await user.click(trigger);
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeEnabled();
  });

  it("is read-only for a snapshot without a target and never loads", async () => {
    const server = capabilityServer();
    render(() => (
      <PelenApiProvider apiBase="/api">
        <AiCapabilityCard capability="embedding" snapshot={withEmbedding} fetch={server.fetch} ladderDefaultOpen notice={<p>Index: 12 documents</p>} />
        <AiCapabilityCard capability="chat" snapshot={withEmbedding} fetch={server.fetch} />
      </PelenApiProvider>
    ));
    expect(screen.getByText("Index: 12 documents")).toBeInTheDocument();
    expect(screen.getByText("The embedding model is read-only here.")).toBeInTheDocument();
    expect(screen.getByText("The chat model is read-only here.")).toBeInTheDocument();
    expect(radio(/Nomic Embed/)).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save embedding ladder" })).not.toBeInTheDocument();
    await Promise.resolve();
    expect(server.calls).toEqual([]);
  });

  it("saves a controlled snapshot through its client and reports the result", async () => {
    const user = userEvent.setup();
    const next: AiSettingsSnapshot = {
      ...withEmbedding,
      capabilities: { embedding: { ...embedding, ladder: { ...embedding.ladder!, revision: "e2", saved: [{ provider: "lmstudio", model: "nomic-embed" }] }, effective: { provider: "lmstudio", model: "nomic-embed" } } },
    };
    const save = vi.fn(async () => next);
    const client = { get: vi.fn(), save: vi.fn(), reset: vi.fn(), capabilities: { save, models: vi.fn(), refreshModels: vi.fn() } };
    const [snapshot, setSnapshot] = createSignal(withEmbedding);
    render(() => <AiCapabilityCard capability="embedding" snapshot={snapshot()} client={client} onSaved={setSnapshot} />);
    await user.click(radio(/Nomic Embed/));
    await user.click(screen.getByRole("button", { name: "Save embedding model" }));
    await user.click(await screen.findByRole("button", { name: "Replace ladder" }));
    expect(await screen.findByText("lmstudio / nomic-embed")).toBeInTheDocument();
    expect(save).toHaveBeenCalledWith(
      { capability: "embedding", expectedRevision: "e1", routes: [{ provider: "lmstudio", model: "nomic-embed" }] },
      expect.any(AbortSignal),
    );
    expect(client.get).not.toHaveBeenCalled();
  });

  it("shows load errors with a retry and capabilities the server does not expose", async () => {
    const user = userEvent.setup();
    const server = capabilityServer({ capabilities: { image: true } });
    server.intercept(() => new Response("", { status: 500 }));
    render(() => <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load AI settings.");
    server.intercept(undefined);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Embedding settings unavailable")).toBeInTheDocument();
  });

  it("hides sections and still offers a reset without the ladder section", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => (
      <AiCapabilityCard
        capability="image" endpoint={SETTINGS} fetch={server.fetch}
        sections={{ fallbackLadder: false, providers: false }}
      />
    ));
    await user.click(await screen.findByRole("tab", { name: "beta" }));
    expect(screen.queryByRole("button", { name: "Image fallback ladder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Image provider status" })).not.toBeInTheDocument();
    const reset = screen.getByRole("button", { name: "Reset image model to defaults" });
    expect(reset).toBeDisabled();
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    await waitFor(() => expect(reset).toBeEnabled());
    await user.click(reset);
    expect(await screen.findByText("alpha / paint-1")).toBeInTheDocument();
  });

  it("switches language live", async () => {
    const [locale, setLocale] = createSignal("en");
    render(() => (
      <PelenUiProvider locale={locale()}>
        <AiCapabilityCard capability="embedding" snapshot={withEmbedding} />
      </PelenUiProvider>
    ));
    expect(screen.getByRole("tablist", { name: "Embedding model sources" })).toBeInTheDocument();
    setLocale("de");
    expect(screen.getByRole("heading", { name: "Embedding-Modell" })).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Embedding-Modellquellen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Embedding-Fallback-Kette" })).toBeInTheDocument();
    expect(radio(/Nomic Embed/)).toHaveTextContent("Nicht geladen");
  });
});

describe("AiSettingsPanel capabilities", () => {
  it("replaces the chat cards, keeps the others and calls the panel's callbacks", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const onSaveOverride = vi.fn();
    render(() => (
      <AiSettingsPanel endpoint={SETTINGS} fetch={server.fetch} capabilities={["chat"]} onSaveOverride={onSaveOverride} />
    ));
    expect(await screen.findByRole("heading", { name: "Chat model" })).toBeInTheDocument();
    for (const name of ["Active AI Model", "Model override", "Fallback ladder"]) {
      expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
    }
    expect(screen.getByRole("heading", { name: "Models" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Providers" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /chat-b/ }));
    await user.click(screen.getByRole("button", { name: "Save Override" }));
    await waitFor(() => expect(onSaveOverride).toHaveBeenCalledWith({ provider: "beta", model: "chat-b" }));

    server.intercept((call) => (call === `DELETE ${SETTINGS}` ? new Response("", { status: 500 }) : undefined));
    await user.click(screen.getByRole("button", { name: "Reset to Defaults" }));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not update AI settings.");
  });

  it("still hides the parts of the chat card that the panel's sections turn off", async () => {
    const server = capabilityServer();
    render(() => (
      <AiSettingsPanel
        endpoint={SETTINGS} fetch={server.fetch} capabilities={["chat"]}
        sections={{ fallbackLadder: false, modelOverride: false }}
      />
    ));
    await screen.findByRole("heading", { name: "Chat model" });
    expect(screen.queryByRole("button", { name: "Fallback ladder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Override" })).not.toBeInTheDocument();
  });

  it("hides a model in the chat card while a controlled panel still disables it", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const snapshot = (await (await server.fetch(SETTINGS)).json()) as AiSettingsSnapshot;
    const list = async (provider: string) => ({
      provider, issues: [], checkedAt: null,
      models: snapshot.catalog.filter((entry) => entry.provider === provider).map((entry) => ({ ...entry, source: "catalog" as const })),
    });
    const free = snapshot.catalog.find((entry) => !snapshot.modelSettings!.inUse.some((route) => route.model === entry.model))
      ?? snapshot.catalog.at(-1)!;
    const settings = { ...snapshot, modelSettings: { editable: true, disabled: [], inUse: [] } };
    render(() => (
      <AiSettingsPanel
        snapshot={settings} capabilities={["chat"]} sections={{ providers: false }}
        modelsClient={{ list, refresh: list, setEnabled: () => new Promise(() => {}) }}
      />
    ));
    const row = () => screen.queryByRole("button", { name: new RegExp(`${free.model}.*${free.provider}`) });
    await waitFor(() => expect(row()).toBeInTheDocument());
    await user.click(await screen.findByRole("tab", { name: new RegExp(free.provider) }));
    await user.click(screen.getByRole("switch", { name: new RegExp(`${free.model} from ${free.provider}`) }));
    await waitFor(() => expect(row()).not.toBeInTheDocument());
  });

  it("edits the chat ladder of a controlled snapshot with the panel's ladder client", async () => {
    const user = userEvent.setup();
    const ladder = { revision: "1", deployment: [{ provider: "anthropic", model: "claude-x" }, { provider: "openai", model: "gpt-x" }], saved: null, invalid: false };
    const snapshot: AiSettingsSnapshot = { ...withEmbedding, ladderSettings: ladder };
    const saved: AiSettingsSnapshot = { ...snapshot, ladderSettings: { ...ladder, revision: "2", saved: [{ provider: "openai", model: "gpt-x" }] } };
    const ladderClient = { save: vi.fn(async () => saved), models: vi.fn(), refreshModels: vi.fn() };
    const onLadderSaved = vi.fn();
    render(() => (
      <AiSettingsPanel
        snapshot={snapshot} ladderClient={ladderClient} onLadderSaved={onLadderSaved}
        capabilities={["chat", "embedding"]} capabilityCards={{ chat: { ladderDefaultOpen: true } }}
      />
    ));
    await user.click(screen.getByRole("button", { name: "Remove Anthropic" }));
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await waitFor(() => expect(onLadderSaved).toHaveBeenCalledWith(saved));
    expect(screen.getByText("The embedding model is read-only here.")).toBeInTheDocument();
  });
});

describe("VoiceSettingsCard speech-to-text ladder", () => {
  it("edits the ladder inside ChatSettingsPanel", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => (
      <ChatSettingsPanel endpoint={SETTINGS} fetch={server.fetch} persist={false} voiceCardProps={{ defaultMode: "provider", persistMode: false }} />
    ));
    const trigger = await screen.findByRole("button", { name: "Transcription fallback ladder" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Move beta up" }));
    await user.click(screen.getByRole("button", { name: "Save transcription ladder" }));
    await waitFor(() => expect(trigger).toHaveAccessibleDescription("beta/listen-1 → alpha/hear-1"));
    expect(screen.getByText("beta / listen-1")).toBeInTheDocument();
    expect(screen.getByText("Saved ladder")).toBeInTheDocument();
    expect(server.count(`GET ${SETTINGS}`)).toBe(1);
  });

  it("keeps the ladder read-only when the host passes its own or no voice client", async () => {
    const server = capabilityServer();
    for (const voiceClient of [null, { save: vi.fn(), reset: vi.fn() }]) {
      const { unmount } = render(() => (
        <ChatSettingsPanel
          endpoint={SETTINGS} fetch={server.fetch} persist={false} voiceClient={voiceClient}
          voiceCardProps={{ defaultMode: "provider", persistMode: false, ladderDefaultOpen: true }}
        />
      ));
      expect(await screen.findByRole("list", { name: "Transcription fallback routes" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Save transcription ladder" })).not.toBeInTheDocument();
      unmount();
    }
  });

  it("keeps a ladder draft when unrelated voice card props change", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const [language, setLanguage] = createSignal("en-US");
    render(() => (
      <ChatSettingsPanel
        endpoint={SETTINGS} fetch={server.fetch} persist={false}
        voiceCardProps={{ defaultMode: "provider", persistMode: false, ladderDefaultOpen: true, class: language() }}
      />
    ));
    await user.click(await screen.findByRole("button", { name: "Move beta up" }));
    setLanguage("de-DE");
    expect(screen.getByRole("button", { name: "Save transcription ladder" })).toBeEnabled();
  });

  it("derives a ladder client from the API Base and stays read-only with a custom client", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const voiceSettings = ((await (await server.fetch(SETTINGS)).json()) as AiSettingsSnapshot).voiceSettings!;
    const onSaved = vi.fn();
    const { unmount } = render(() => (
      <VoiceSettingsCard
        apiBase="/api" fetch={server.fetch} defaultMode="provider" persistMode={false} ladderDefaultOpen
        voiceSettings={voiceSettings} onVoiceSettingsSaved={onSaved}
      />
    ));
    await user.click(screen.getByRole("button", { name: "Remove alpha" }));
    await user.click(screen.getByRole("button", { name: "Save transcription ladder" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    unmount();

    render(() => (
      <VoiceSettingsCard
        apiBase="/api" voiceClient={{ save: vi.fn(), reset: vi.fn() }} defaultMode="provider" persistMode={false}
        ladderDefaultOpen voiceSettings={voiceSettings}
      />
    ));
    expect(screen.getByRole("list", { name: "Transcription fallback routes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save transcription ladder" })).not.toBeInTheDocument();
  });
});

describe("createAiSettings capabilities", () => {
  const setup = async () => {
    const server = capabilityServer();
    const { settings, dispose } = createRoot((disposeRoot) => ({
      settings: createAiSettings({ endpoint: SETTINGS, fetch: server.fetch }),
      dispose: disposeRoot,
    }));
    await settings.refresh();
    return { server, settings, dispose };
  };
  const capability = (settings: AiSettingsController, name: "embedding" | "image" | "transcription") =>
    capabilityState(settings.snapshot()!, name)!;

  it("saves ladders and lists or refreshes models", async () => {
    const { server, settings, dispose } = await setup();
    await settings.capabilities!.save({ capability: "image", expectedRevision: "0", routes: [{ provider: "beta", model: "sketch-1" }] });
    expect(capability(settings, "image").effective).toEqual({ provider: "beta", model: "sketch-1" });
    expect((await settings.capabilities!.models("embedding", "beta")).models[0]).toMatchObject({ space: "embed-small" });
    await settings.capabilities!.refreshModels("transcription", "alpha");
    expect(server.calls.slice(-2)).toEqual([`GET ${CAPABILITIES}`, `POST ${CAPABILITIES}`]);
    await expect(settings.capabilities!.save({ capability: "image", expectedRevision: "0", routes: null }))
      .rejects.toMatchObject({ status: 409 });
    dispose();
  });

  it("converges after overlapping writes, whatever response arrives last", async () => {
    for (const slow of ["embedding", "chat"] as const) {
      const { server, settings, dispose } = await setup();
      const stale = await (await server.fetch(SETTINGS)).json() as AiSettingsSnapshot;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const slowCall = slow === "embedding" ? `PUT ${CAPABILITIES}` : `PUT ${SETTINGS}`;
      server.intercept(async (call, body) => {
        if (call !== slowCall) return undefined;
        // The server applied this write before the other one and answers late, without knowing the other.
        server.intercept(undefined);
        const own = await (await server.fetch(call.slice(4), { method: "PUT", body, headers: { "content-type": "application/json" } })).json() as AiSettingsSnapshot;
        await gate;
        return Response.json(slow === "embedding"
          ? { ...stale, capabilities: { ...stale.capabilities, embedding: own.capabilities!.embedding } }
          : { ...own, capabilities: stale.capabilities });
      });
      const embeddingSave = () => settings.capabilities!.save({ capability: "embedding", expectedRevision: "0", routes: [{ provider: "alpha", model: "embed-large" }] });
      const chatSave = () => settings.save({ provider: "beta", model: "chat-b" });
      const first = slow === "embedding" ? embeddingSave() : chatSave();
      await new Promise((resolve) => setTimeout(resolve, 5));
      await (slow === "embedding" ? chatSave() : embeddingSave());
      release();
      await first;
      // The late embedding response must not bring back the old override, not even until the final read.
      if (slow === "embedding") expect(settings.snapshot()!.override).toEqual({ provider: "beta", model: "chat-b" });
      await waitFor(() => {
        expect(settings.snapshot()!.override).toEqual({ provider: "beta", model: "chat-b" });
        expect(capability(settings, "embedding").effective).toEqual({ provider: "alpha", model: "embed-large" });
      });
      dispose();
    }
  });

  const pinVoice = { provider: "beta", model: "listen-1" };
  const others = {
    voice: {
      call: `PUT ${SETTINGS}/voice`,
      run: (settings: AiSettingsController) => settings.voice!.save(pinVoice),
      check: (settings: AiSettingsController) => expect(settings.snapshot()!.voiceSettings!.override).toEqual(pinVoice),
    },
    ladder: {
      call: `PUT ${SETTINGS}/ladder`,
      run: (settings: AiSettingsController) => settings.ladder!.save({
        expectedRevision: settings.snapshot()!.ladderSettings!.revision,
        routes: [{ provider: "beta", model: "chat-b" }],
      }),
      check: (settings: AiSettingsController) =>
        expect(settings.snapshot()!.ladderSettings!.saved).toEqual([{ provider: "beta", model: "chat-b" }]),
    },
    image: {
      call: `PUT ${CAPABILITIES}`,
      run: (settings: AiSettingsController) => settings.capabilities!.save({
        capability: "image", expectedRevision: "0", routes: [{ provider: "beta", model: "sketch-1" }],
      }),
      check: (settings: AiSettingsController) =>
        expect(capability(settings, "image").effective).toEqual({ provider: "beta", model: "sketch-1" }),
    },
  };

  it.each(Object.keys(others) as (keyof typeof others)[])(
    "keeps a finished %s write when an older embedding or transcription response arrives later",
    async (name) => {
      for (const late of ["embedding", "transcription"] as const) {
        const { server, settings, dispose } = await setup();
        const other = others[name];
        const route = late === "embedding"
          ? { provider: "alpha", model: "embed-large" }
          : { provider: "beta", model: "listen-1" };
        const held = lateAnswer(server, `PUT ${CAPABILITIES}`);
        const first = settings.capabilities!.save({ capability: late, expectedRevision: "0", routes: [route] });
        await held.applied;
        await other.run(settings);
        other.check(settings);
        const reads = server.count(`GET ${SETTINGS}`);
        held.release();
        await first;
        // Before the final read: the late response must change only its own capability.
        other.check(settings);
        expect(capability(settings, late).ladder!.saved).toEqual([route]);
        await waitFor(() => expect(server.count(`GET ${SETTINGS}`)).toBe(reads + 1));
        await waitFor(() => expect(settings.loading()).toBe(false));
        other.check(settings);
        expect(capability(settings, late).ladder!.saved).toEqual([route]);
        dispose();
      }
    },
  );

  it.each(Object.keys(others) as (keyof typeof others)[])(
    "keeps a finished embedding write when an older %s response arrives later",
    async (name) => {
      const { server, settings, dispose } = await setup();
      const other = others[name];
      const held = lateAnswer(server, other.call);
      const first = other.run(settings);
      await held.applied;
      const route = { provider: "alpha", model: "embed-large" };
      const reads = server.count(`GET ${SETTINGS}`);
      await settings.capabilities!.save({ capability: "embedding", expectedRevision: "0", routes: [route] });
      // The final read waits until no write is running any more.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(server.count(`GET ${SETTINGS}`)).toBe(reads);
      held.release();
      await first;
      // The late response was read before the embedding write and must not bring back the old ladder.
      expect(capability(settings, "embedding").ladder!.saved).toEqual([route]);
      await waitFor(() => expect(server.count(`GET ${SETTINGS}`)).toBe(reads + 1));
      await waitFor(() => {
        other.check(settings);
        expect(capability(settings, "embedding").ladder!.saved).toEqual([route]);
      });
      dispose();
    },
  );

  it("keeps a capability save that is committed while a chat ladder save reads the final state", async () => {
    const { server, settings, dispose } = await setup();
    let sendLadder!: () => void;
    const gate = new Promise<void>((resolve) => { sendLadder = resolve; });
    server.intercept(async (call) => {
      if (call === `PUT ${SETTINGS}/ladder`) await gate;
    });
    const saving = others.ladder.run(settings);
    // Answered before the server sees the ladder, so the snapshot still has the old one.
    await others.voice.run(settings);
    // The ladder save now reads the settings; hold that answer while the image save finishes.
    const read = lateAnswer(server, `GET ${SETTINGS}`);
    sendLadder();
    await read.applied;
    await others.image.run(settings);
    read.release();
    await saving;
    others.image.check(settings);
    others.ladder.check(settings);
    await new Promise((resolve) => setTimeout(resolve, 20));
    others.image.check(settings);
    others.voice.check(settings);
    dispose();
  });

  it("keeps the newest of two saves of one capability", async () => {
    const { server, settings, dispose } = await setup();
    const held = lateAnswer(server, `PUT ${CAPABILITIES}`);
    const save = (expectedRevision: string, model: string) => settings.capabilities!.save({
      capability: "embedding", expectedRevision, routes: [{ provider: "alpha", model }],
    });
    const first = save("0", "embed-large");
    await held.applied;
    await settings.refresh();
    await save(capability(settings, "embedding").ladder!.revision, "embed-small");
    held.release();
    await first;
    expect(capability(settings, "embedding").effective).toEqual({ provider: "alpha", model: "embed-small" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(capability(settings, "embedding").effective).toEqual({ provider: "alpha", model: "embed-small" });
    dispose();
  });

  it("keeps the second of two saves of one capability that answer in order", async () => {
    const { server, settings, dispose } = await setup();
    const save = (expectedRevision: string, model: string) => settings.capabilities!.save({
      capability: "embedding", expectedRevision, routes: [{ provider: "alpha", model }],
    });
    const one = lateAnswer(server, `PUT ${CAPABILITIES}`);
    const first = save("0", "embed-large");
    await one.applied;
    await settings.refresh();
    const two = lateAnswer(server, `PUT ${CAPABILITIES}`);
    const second = save(capability(settings, "embedding").ladder!.revision, "embed-small");
    await two.applied;
    one.release();
    await first;
    two.release();
    const effective = { provider: "alpha", model: "embed-small" };
    expect(capabilityState(await second, "embedding")!.effective).toEqual(effective);
    expect(capability(settings, "embedding").effective).toEqual(effective);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(capability(settings, "embedding").effective).toEqual(effective);
    dispose();
  });

  it("keeps both writes that start before the first snapshot", async () => {
    const server = capabilityServer();
    const { settings, dispose } = createRoot((disposeRoot) => ({
      settings: createAiSettings({ endpoint: SETTINGS, fetch: server.fetch }),
      dispose: disposeRoot,
    }));
    const pin = { provider: "beta", model: "chat-b" };
    const route = { provider: "beta", model: "sketch-1" };
    const held = lateAnswer(server, `PUT ${SETTINGS}`);
    const first = settings.save(pin);
    await held.applied;
    await settings.capabilities!.save({ capability: "image", expectedRevision: "0", routes: [route] });
    held.release();
    await first;
    const check = () => {
      expect(settings.snapshot()!.override).toEqual(pin);
      expect(capability(settings, "image").effective).toEqual(route);
    };
    check();
    await waitFor(() => expect(server.count(`GET ${SETTINGS}`)).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    check();
    dispose();
  });

  it("follows the client's support and rejects malformed responses", async () => {
    const get = vi.fn(async () => withEmbedding);
    const base = { get, save: vi.fn(), reset: vi.fn() };
    await createRoot(async (dispose) => {
      expect(createAiSettings({ client: base }).capabilities).toBeUndefined();
      const capabilities = { save: vi.fn(async () => ({}) as AiSettingsSnapshot), models: vi.fn(async () => ({ capability: "image" })), refreshModels: vi.fn() };
      const settings = createAiSettings({ client: { ...base, capabilities: capabilities as unknown as AiCapabilitiesClient } });
      await expect(settings.capabilities!.save({ capability: "image", expectedRevision: "1", routes: null })).rejects.toThrow("Invalid AI settings response.");
      await expect(settings.capabilities!.models("embedding", "alpha")).rejects.toThrow("Invalid provider models response.");
      dispose();
    });
  });
});

describe("isAiSettingsSnapshot capabilities", () => {
  const withState = (patch: object) => ({ ...withEmbedding, capabilities: { embedding: { ...embedding, ...patch } } });

  it("accepts real snapshots, unknown capabilities and unusable saved ladders", async () => {
    const server = capabilityServer();
    const snapshot = await (await server.fetch(SETTINGS)).json() as AiSettingsSnapshot;
    expect(snapshot.voiceSettings?.ladderSettings).toBeDefined();
    expect(isAiSettingsSnapshot(snapshot)).toBe(true);
    expect(isAiSettingsSnapshot({ ...withEmbedding, capabilities: { video: 1 } })).toBe(true);
    for (const patch of [{ dimensions: -5 }, { dimensions: 0 }, { dimensions: 1.5 }, { space: "" }]) {
      expect(isAiSettingsSnapshot(withState({ catalog: [{ ...embedding.catalog[0]!, ...patch }] }))).toBe(false);
    }
    expect(isAiSettingsSnapshot(withState({ ladder: { ...embedding.ladder, saved: [], invalid: true } }))).toBe(true);
  });

  it.each([
    ["an array", { ...withEmbedding, capabilities: [] }],
    ["a broken provider", withState({ providers: [{ id: "x", state: "maybe" }] })],
    ["a broken model", withState({ catalog: [{ provider: "x", model: "y", capabilities: [], loaded: "no" }] })],
    ["a broken route", withState({ routes: [{ provider: "x", model: "y" }] })],
    ["an empty valid ladder", withState({ ladder: { ...embedding.ladder, saved: [] } })],
    ["a widened capability tag", withState({ catalog: [{ provider: "x", model: "y", capabilities: ["embedding"] }] })],
  ])("rejects %s", (_name, value) => {
    expect(isAiSettingsSnapshot(value)).toBe(false);
  });
});

describe("embedding ladder", () => {
  const a = { provider: "p", model: "a" };
  const b = { provider: "q", model: "b" };
  const c = { provider: "q", model: "c" };
  const models = [
    { ...a, capabilities: [], space: "s", dimensions: 8 },
    { ...b, capabilities: [], space: "s", dimensions: 8 },
    { ...c, capabilities: [], space: "s", dimensions: 16 },
  ];

  it("replaces the first step or moves a known step to the front", () => {
    expect(withFirstStep([a, b], c)).toEqual([c, b]);
    expect(withFirstStep([a, b], b)).toEqual([b, a]);
    expect(withFirstStep([], a)).toEqual([a]);
    // Gemini treats both IDs as one model, and the server rejects duplicate steps.
    expect(withFirstStep([a, { provider: "gemini", model: "models/embed" }], { provider: "gemini", model: "embed" }))
      .toEqual([{ provider: "gemini", model: "embed" }, a]);
  });

  it("compares a pick with every active step", () => {
    const row = (model: string, dimensions?: number) => ({
      provider: "p", model, space: "one", capabilities: [], ...(dimensions ? { dimensions } : {}),
    });
    const catalog = [row("a"), row("b", 8), row("c", 16)];
    const step = (model: string) => ({ provider: "p", model });
    expect(requiresReindex(catalog, [step("a"), step("b")], [step("c")])).toBe(true);
    expect(requiresReindex(catalog, [step("a"), step("b")], [step("b"), step("a")])).toBe(false);
    // The first new step may be the one without dimensions.
    expect(requiresReindex(catalog, [step("b")], [step("a"), step("c")])).toBe(true);
    // The server rejects this one, so there is nothing to confirm.
    expect(requiresReindex(catalog, [step("z")], [step("a"), step("b"), step("c")])).toBe(false);
    expect(requiresReindex(catalog, [step("models/b")], [step("b")])).toBe(false);
    expect(sharesEveryStep(catalog, [step("a"), step("b")], step("c"))).toBe(false);
    expect(sharesEveryStep(catalog, [step("a"), step("b")], step("b"))).toBe(true);
  });

  it("requires a new index for another space or vector length", () => {
    expect(requiresReindex(models, [a], [b, a])).toBe(false);
    expect(requiresReindex(models, [a], [c])).toBe(true);
    expect(requiresReindex(models, [a], [{ provider: "q", model: "unlisted" }])).toBe(true);
    expect(requiresReindex(models, [], [c])).toBe(false);
    // The server rejects a mixed ladder, so there is nothing to confirm.
    expect(requiresReindex(models, [a], [c, b])).toBe(false);
  });
});
