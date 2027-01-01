import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createRoot, createSignal, Show } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AiCapability, AiSettingsClient, AiSettingsSnapshot } from "../../src/chat/index.js";
import { AiCapabilityCard, type AiCapabilityCardProps } from "../../src/ui/ai/ai-capability-card.js";
import { AiSettingsPanel } from "../../src/ui/ai/ai-settings-panel.js";
import { createAiSettings, type AiSettingsController } from "../../src/ui/ai/create-ai-settings.js";
import { requiresReindex, sharesEveryStep, withFirstStep } from "../../src/ui/ai/embedding-ladder.js";
import { isAiSettingsSnapshot } from "../../src/ui/ai/validate-snapshot.js";
import { ChatSettingsPanel } from "../../src/ui/chat/chat-settings-panel.js";
import { PelenUiProvider } from "../../src/ui/i18n/index.js";
import { VoiceSettingsCard } from "../../src/ui/voice/voice-settings-card.js";
import {
  defaultsSnapshot,
  embeddingState as embedding,
  fakeSettingsClient,
  withCapability,
} from "./fixtures/ai-settings.js";
import { capabilityServer, LADDERS, SETTINGS, type CapabilityServer } from "./helpers/capability-server.js";

const withEmbedding = withCapability(defaultsSnapshot, "embedding", {});
const withImage = withCapability(defaultsSnapshot, "image", {
  effective: { provider: "lmstudio", model: "paint" },
  catalog: ["paint", "other-paint"].map((model) => ({
    provider: "lmstudio", model, label: model === "paint" ? "Paint" : "Other Paint", capabilities: [],
  })),
  routes: [{ provider: "lmstudio", model: "paint", state: "ready" }],
  ladder: { revision: "i1", deployment: [{ provider: "lmstudio", model: "paint" }], saved: null, invalid: false },
});
/** The embedding settings after `nomic-embed` was disabled. */
const withoutNomic: AiSettingsSnapshot = {
  ...withCapability(withEmbedding, "embedding", {
    catalog: embedding.catalog.filter((row) => row.model !== "nomic-embed"),
  }),
  models: { editable: true, disabled: [{ provider: "lmstudio", model: "nomic-embed" }], inUse: [] },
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

/** Renders a card with its own controller and returns the controller. */
function cardWithController({ client, ...props }: AiCapabilityCardProps & { client: AiSettingsClient }) {
  let settings!: AiSettingsController;
  render(() => {
    settings = createAiSettings({ client });
    return <AiCapabilityCard {...props} controller={settings} />;
  });
  return settings;
}

const putLadder = (server: CapabilityServer, capability: string, expectedRevision: string, routes: object[]) =>
  server.fetch(LADDERS, {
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

    for (const name of ["Provider", "Chat model sources", "Embedding model sources", "Image model sources", "Transcription model sources"]) {
      expect(screen.getAllByRole("tablist", { name })).toHaveLength(1);
    }
    for (const name of ["Fallback routes", "Embedding fallback routes", "Image fallback routes", "Transcription fallback routes"]) {
      expect(screen.getAllByRole("list", { name })).toHaveLength(1);
    }
    for (const name of [
      "Save ladder", "Save embedding ladder", "Save image ladder", "Save transcription ladder",
      "Reset to defaults", "Reset embedding ladder to defaults",
      "Add fallback step", "Add embedding fallback step",
      "Save chat model", "Save embedding model", "Save image model", "Save transcription model",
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
    expect(saved.capabilities.image?.ladder?.saved).toEqual([{ provider: "beta", model: "sketch-1" }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the other ladder steps when a pick becomes the first one", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    await putLadder(server, "image", "0", [{ provider: "alpha", model: "paint-1" }, { provider: "beta", model: "sketch-1" }]);
    const onSaved = vi.fn();
    render(() => <AiCapabilityCard capability="image" endpoint={SETTINGS} fetch={server.fetch} onSaved={onSaved} />);
    await screen.findByText("alpha / paint-1");
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    await screen.findByText("beta / sketch-1");
    expect((onSaved.mock.calls[0]![0] as AiSettingsSnapshot).capabilities.image?.ladder?.saved).toEqual([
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
    expect(server.count(`PUT ${LADDERS}`)).toBe(0);
    // The page becomes accessible again once the dialog is gone, and the choice is kept.
    await waitFor(() => expect(radio(/Large/)).toHaveAttribute("aria-checked", "true"));

    await user.click(save);
    await user.click(await screen.findByRole("button", { name: "Replace ladder" }));
    expect(await screen.findByText("alpha / embed-large")).toBeInTheDocument();
    expect(server.count(`PUT ${LADDERS}`)).toBe(1);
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
    await putLadder(server, "embedding", "0", [{ provider: "alpha", model: "embed-large" }]);
    render(() => <AiCapabilityCard capability="embedding" endpoint={SETTINGS} fetch={server.fetch} ladderDefaultOpen />);
    await screen.findByText("alpha / embed-large");
    const reset = screen.getByRole("button", { name: "Reset embedding ladder to defaults" });
    await user.click(reset);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(server.count(`PUT ${LADDERS}`)).toBe(1);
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
    const client = fakeSettingsClient(withEmbedding, {
      models: async ({ capability, provider }) => ({
        capability,
        provider,
        models: [
          { provider, model: "nomic-embed", label: "Nomic Embed", capabilities: [], source: "live" as const, loaded: true },
          { provider, model: "new-embed", label: "New Embed", capabilities: [], source: "live" as const, loaded: false },
          { provider, model: "other-embed", label: "Other Embed", capabilities: [], source: "live" as const },
        ],
        issues: [],
        checkedAt: "2026-12-30T10:00:00.000Z",
      }),
    });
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
    const local = { provider: "lmstudio", model: "qwen3-embedding-8b", label: "Qwen3 Embedding 8B", capabilities: [], space: "qwen3", dimensions: 4096 };
    const unloadedEmbedding = withCapability(defaultsSnapshot, "embedding", {
      effective: null,
      effectiveStatus: { state: "ready" },
      providers: [
        { id: "lmstudio", kind: "openai-compatible", state: "ready", loaded: false },
        { id: "opencode-go", kind: "opencode-go", state: "ready" },
      ],
      catalog: [{ ...local, loaded: false }, { ...local, provider: "opencode-go" }],
      routes: [{ provider: local.provider, model: local.model, state: "ready", loaded: false }],
      ladder: { revision: "e2", deployment: [{ provider: local.provider, model: local.model }], saved: null, invalid: false },
    });
    expect(isAiSettingsSnapshot(unloadedEmbedding)).toBe(true);
    const client = fakeSettingsClient(unloadedEmbedding, {
      models: async ({ capability, provider }) => ({
        capability, provider, models: [{ ...local, source: "live", loaded: true }], issues: [], checkedAt: "2026-12-30T10:05:00.000Z",
      }),
    });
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
    const effective = () => settings.snapshot()!.capabilities.image!.effective;

    let late = lateAnswer(server, `PUT ${LADDERS}`);
    await user.click(screen.getByRole("tab", { name: "beta" }));
    await user.click(radio(/Sketch/));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    await late.applied;
    setShown(false);
    late.release();
    await waitFor(() => expect(effective()).toEqual({ provider: "beta", model: "sketch-1" }));

    // The ladder editor of the card behaves the same.
    setShown(true);
    late = lateAnswer(server, `PUT ${LADDERS}`);
    await user.click(await screen.findByRole("button", { name: "Reset image ladder to defaults" }));
    await late.applied;
    setShown(false);
    late.release();
    await waitFor(() => expect(effective()).toEqual({ provider: "alpha", model: "paint-1" }));
  });

  it("does not bring back a disabled model from an earlier refresh", async () => {
    const user = userEvent.setup();
    const other = { provider: "lmstudio", model: "nomic-embed", label: "Nomic Embed", capabilities: [], source: "live" as const };
    const client = fakeSettingsClient(withEmbedding, {
      models: async ({ capability, provider }) => ({
        capability, provider, models: [other], issues: [], checkedAt: "2026-12-30T10:00:00.000Z",
      }),
    });
    const settings = cardWithController({ capability: "embedding", client, ladderDefaultOpen: true });
    await user.click(await screen.findByRole("button", { name: "Refresh embedding models from lmstudio" }));
    await waitFor(() => expect(radio(/Nomic Embed/)).not.toHaveTextContent("Not loaded"));
    settings.applySnapshot(withoutNomic);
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
        capabilityCards={{ image: { title: `Images ${count()}` } }}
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

  it("starts fresh when it shows another capability", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const [capability, setCapability] = createSignal<"embedding" | "image">("embedding");
    render(() => <AiCapabilityCard capability={capability()} endpoint={SETTINGS} fetch={server.fetch} />);
    await screen.findByText("alpha / embed-small");
    const late = lateAnswer(server, `PUT ${LADDERS}`);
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
    const late = lateAnswer(server, `PUT ${LADDERS}`);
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
    const search = await screen.findByRole("textbox", { name: "Search chat models" });
    await waitFor(() => expect(servers[1]!.count(`GET ${SETTINGS}`)).toBe(1));
    const save = () => screen.getByRole("button", { name: "Save chat model" });
    await user.type(search, "chat-b");
    await user.click(await screen.findByRole("radio", { name: /chat-b/ }));
    expect(save()).toBeEnabled();
    setTitle("Chat model");
    expect(screen.getByRole("textbox", { name: "Search chat models" })).toBe(search);
    expect(save()).toBeEnabled();
    setTarget(1);
    expect(screen.getByRole("textbox", { name: "Search chat models" })).toHaveValue("");
    expect(save()).toBeDisabled();
  });

  it("keeps the message of a failed save when only another spread prop changes", async () => {
    const user = userEvent.setup();
    const client = fakeSettingsClient(withImage, { saveLadder: () => Promise.reject(new Error("offline")) });
    const controller = createRoot((dispose) => {
      onTestFinished(dispose);
      return createAiSettings({ client });
    });
    const [config, setConfig] = createSignal<AiCapabilityCardProps>({ capability: "image", controller });
    render(() => <AiCapabilityCard {...config()} />);
    await user.click(await screen.findByRole("radio", { name: /Other Paint/ }));
    await user.click(screen.getByRole("button", { name: "Save image model" }));
    const alert = await screen.findByRole("alert");
    setConfig({ ...config(), title: "Pictures" });
    expect(screen.getByText("Pictures")).toBeInTheDocument();
    expect(alert).toBeInTheDocument();
    controller.applySnapshot({ ...withImage });
    expect(alert).not.toBeInTheDocument();
  });

  it("cannot save a pick that was disabled in the meantime", async () => {
    const user = userEvent.setup();
    const settings = cardWithController({ capability: "embedding", client: fakeSettingsClient(withEmbedding) });
    await user.click(await screen.findByRole("radio", { name: /Nomic Embed/ }));
    expect(screen.getByRole("button", { name: "Save embedding model" })).toBeEnabled();
    settings.applySnapshot(withoutNomic);
    expect(screen.getByRole("button", { name: "Save embedding model" })).toBeDisabled();
    expect(radio(/Qwen Embed/)).toHaveAttribute("aria-checked", "true");
    settings.applySnapshot(withEmbedding);
    expect(radio(/Nomic Embed/)).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: "Save embedding model" })).toBeDisabled();
  });

  it("names providers like the rest of the settings", async () => {
    const named = { ...withEmbedding, providers: [{ id: "lmstudio", label: "LM Studio", state: "ready" as const }] };
    const settings = cardWithController({ capability: "embedding", client: fakeSettingsClient(named) });
    expect(within(await screen.findByRole("list", { name: "Embedding provider status" })).getByText("LM Studio")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "LM Studio" })).toBeInTheDocument();
    // The server may leave out the status of a provider that only a route or a model names.
    settings.applySnapshot(withCapability(named, "embedding", {
      providers: embedding.providers.filter(({ id }) => id !== "lmstudio"),
    }));
    expect(screen.getByRole("tab", { name: "LM Studio" })).toBeInTheDocument();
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
    const late = lateAnswer(server, `PUT ${LADDERS}`);
    await user.click(screen.getByRole("button", { name: "Save ladder" }));
    await late.applied;
    setShown(false);
    late.release();
    await waitFor(() => expect(settings.snapshot()!.capabilities.chat!.ladder!.saved?.[0]?.provider).toBe("beta"));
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
    expect(server.count(`PUT ${LADDERS}`)).toBe(0);
  });

  it("makes a picked model the first step of any ladder and describes the collapsed ladder", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    render(() => {
      const settings = createAiSettings({ endpoint: SETTINGS, fetch: server.fetch });
      return (
        <>
          <section aria-label="chat card"><AiCapabilityCard capability="chat" controller={settings} /></section>
          <section aria-label="transcription card"><AiCapabilityCard capability="transcription" controller={settings} /></section>
        </>
      );
    });
    for (const [capability, ladder, model, before, after] of [
      ["chat", "Fallback ladder", "chat-b", "alpha/chat-a → beta/chat-b", "beta/chat-b → alpha/chat-a"],
      ["transcription", "Transcription fallback ladder", "listen-1", "alpha/hear-1 → beta/listen-1", "beta/listen-1 → alpha/hear-1"],
    ] as const) {
      const card = within(await screen.findByRole("region", { name: `${capability} card` }));
      const trigger = await card.findByRole("button", { name: ladder });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger).toHaveAccessibleDescription(before);
      expect(card.getByText("Deployment Defaults")).toBeInTheDocument();
      await user.click(card.getByRole("tab", { name: "beta" }));
      await user.click(card.getByRole("radio", { name: new RegExp(model) }));
      await user.click(card.getByRole("button", { name: `Save ${capability} model` }));
      await waitFor(() => expect(trigger).toHaveAccessibleDescription(after));
      expect(card.getByText(`beta / ${model}`)).toBeInTheDocument();
      expect(card.getByText("Saved ladder")).toBeInTheDocument();
    }
  });

  it("shows until when the first step cools down while no step is ready", async () => {
    const until = "2026-12-06T21:00:00.000Z";
    const snapshot = withCapability(defaultsSnapshot, "chat", {
      effective: null, effectiveStatus: { state: "cooldown", cooldownUntil: until },
    });
    const { container } = render(() => (
      <AiCapabilityCard capability="chat" client={fakeSettingsClient(snapshot)} sections={{ providers: false }} />
    ));
    expect(await screen.findByText("No ready chat route")).toBeInTheDocument();
    expect(container.querySelector(`time[datetime="${until}"]`)).toBeInTheDocument();
  });

  it("offers discovered chat models, except Disabled Models, and marks model features", async () => {
    const client = fakeSettingsClient(
      { ...defaultsSnapshot, models: { editable: true, disabled: [{ provider: "anthropic", model: "off" }], inUse: [] } },
      {
        models: async ({ capability, provider }) => ({
          capability, provider, issues: [], checkedAt: null,
          models: ["fresh", "off"].map((model) => ({ provider, model, capabilities: [], source: "live" })),
        }),
      },
    );
    render(() => <AiCapabilityCard capability="chat" client={client} />);
    expect(await screen.findByRole("radio", { name: /fresh/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /\boff\b/ })).not.toBeInTheDocument();
    expect(radio(/Claude X/)).toHaveTextContent("Vision");
    expect(client.models.mock.calls.map(([query]) => query)).toEqual(
      ["anthropic", "openai", "opencode-go"].map((provider) => ({ capability: "chat", provider })),
    );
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

    await waitFor(() => expect(server.count(`PUT ${LADDERS}`)).toBe(1));
    await waitFor(() => expect(group.getByRole("button", { name: "Save embedding ladder" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Embedding fallback ladder" }))
      .toHaveAccessibleDescription("alpha/embed-small → beta/embed-small-q8");
    expect(chatSteps.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeEnabled();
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

  it("is read-only when the server does not let users edit the ladder", async () => {
    const readOnly = { ...embedding, editable: false, ladder: undefined };
    const snapshot = { ...defaultsSnapshot, capabilities: { embedding: readOnly } };
    const client = fakeSettingsClient(snapshot);
    render(() => (
      <AiCapabilityCard capability="embedding" client={client} ladderDefaultOpen notice={<p>Index: 12 documents</p>} />
    ));
    expect(screen.getByText("Index: 12 documents")).toBeInTheDocument();
    expect(await screen.findByText("The embedding model is read-only here.")).toBeInTheDocument();
    expect(radio(/Nomic Embed/)).toBeDisabled();
    for (const name of [/^Save embedding/, /fallback ladder/, /^Refresh/]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(client.models).not.toHaveBeenCalled();
  });

  it("says that settings are unavailable without a target", () => {
    render(() => <AiCapabilityCard capability="image" />);
    expect(screen.getByText("Image settings unavailable")).toBeInTheDocument();
  });

  it("shows load errors with a retry and capabilities the server does not expose", async () => {
    const user = userEvent.setup();
    const server = capabilityServer({ capabilities: ["image"] });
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
        <AiCapabilityCard capability="embedding" client={fakeSettingsClient(withEmbedding)} />
      </PelenUiProvider>
    ));
    expect(await screen.findByRole("tablist", { name: "Embedding model sources" })).toBeInTheDocument();
    setLocale("de");
    expect(screen.getByRole("heading", { name: "Embedding-Modell" })).toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "Embedding-Modellquellen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Embedding-Fallback-Kette" })).toBeInTheDocument();
    expect(radio(/Nomic Embed/)).toHaveTextContent("Nicht geladen");
  });
});

describe("AiSettingsPanel capabilities", () => {
  it("shows every exposed capability by default and only the requested ones otherwise", async () => {
    const order: AiCapability[] = ["transcription", "chat"];
    for (const [capabilities, names] of [
      [undefined, ["Chat model", "Embedding model", "Image model", "Transcription model", "Models", "Providers"]],
      [order, ["Transcription model", "Chat model", "Models", "Providers"]],
    ] as const) {
      const server = capabilityServer();
      const { unmount } = render(() => (
        <AiSettingsPanel endpoint={SETTINGS} fetch={server.fetch} capabilities={capabilities} />
      ));
      await screen.findByRole("heading", { name: "Providers" });
      expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(names);
      expect(server.count(`GET ${SETTINGS}`)).toBe(1);
      unmount();
    }
  });

  it("reports saves of every card and shows one alert for a failed one", async () => {
    const user = userEvent.setup();
    const server = capabilityServer();
    const onSaved = vi.fn();
    const onCardSaved = vi.fn();
    render(() => (
      <AiSettingsPanel
        endpoint={SETTINGS} fetch={server.fetch} capabilities={["chat"]} sections={{ modelManager: false }}
        onSaved={onSaved} capabilityCards={{ chat: { onSaved: onCardSaved } }}
      />
    ));
    await user.click(await screen.findByRole("tab", { name: "beta" }));
    await user.click(radio(/chat-b/));
    await user.click(screen.getByRole("button", { name: "Save chat model" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(onCardSaved).toHaveBeenCalledOnce();

    server.intercept((call) => (call.startsWith("PUT") ? new Response("", { status: 500 }) : undefined));
    await user.click(screen.getByRole("tab", { name: "alpha" }));
    await user.click(radio(/chat-a/));
    await user.click(screen.getByRole("button", { name: "Save chat model" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not update AI settings.");
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("hides a model everywhere while the server still disables it", async () => {
    const user = userEvent.setup();
    const client = fakeSettingsClient(defaultsSnapshot, { setModelEnabled: () => new Promise(() => {}) });
    render(() => <AiSettingsPanel client={client} sections={{ providers: false }} />);
    expect(await screen.findByRole("radio", { name: /Claude Sonnet/ })).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Enable claude-sonnet from Anthropic" }));
    await waitFor(() => expect(screen.queryByRole("radio", { name: /Claude Sonnet/ })).not.toBeInTheDocument());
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

  it("loads the API Base or a shared controller only once Option 2 is shown", async () => {
    const user = userEvent.setup();
    for (const shared of [false, true]) {
      const server = capabilityServer();
      const { unmount } = render(() => {
        const target = shared
          ? { settings: createAiSettings({ endpoint: SETTINGS, fetch: server.fetch }) }
          : { apiBase: "/api", fetch: server.fetch };
        return <VoiceSettingsCard {...target} defaultMode="browser" persistMode={false} ladderDefaultOpen />;
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(server.calls).toEqual([]);
      await user.click(screen.getByRole("tab", { name: "Provider API (Server)" }));
      await user.click(await screen.findByRole("button", { name: "Remove alpha" }));
      await user.click(screen.getByRole("button", { name: "Save transcription ladder" }));
      expect(await screen.findByText("beta / listen-1")).toBeInTheDocument();
      expect(server.count(`GET ${SETTINGS}`)).toBe(1);
      unmount();
    }
  });
});

describe("isAiSettingsSnapshot capabilities", () => {
  const withState = (patch: object) => withCapability(withEmbedding, "embedding", patch);

  it("accepts real snapshots, unknown capabilities and unusable saved ladders", async () => {
    const server = capabilityServer();
    const snapshot = await (await server.fetch(SETTINGS)).json() as AiSettingsSnapshot;
    expect(snapshot.capabilities.transcription?.ladder).toBeDefined();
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
