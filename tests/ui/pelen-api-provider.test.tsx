import { render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AiSettingsPanel,
  PelenApiProvider,
  createAiSettings,
  createPelenChat,
  createSystemTelemetry,
  pelenEndpoints,
  usePelenApi,
} from "../../src/ui/index.js";

const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
  async () => new Response("{}", { status: 500 }),
);

function fetchedUrls(): string[] {
  return fetchSpy.mock.calls.map((call) => String(call[0]));
}

afterEach(() => {
  vi.unstubAllGlobals();
  fetchSpy.mockClear();
});

describe("Pelen API Context", () => {
  it("exports the Pelen API Context API from @pelen/kit/ui", () => {
    expect(typeof PelenApiProvider).toBe("function");
    expect(typeof usePelenApi).toBe("function");
    expect(typeof pelenEndpoints).toBe("function");
  });

  it("exposes pelenEndpoints", () => {
    expect(pelenEndpoints()).toEqual({
      chat: "/api/chat",
      sessions: "/api/chat/sessions",
      aiSettings: "/api/ai/settings",
      snapshot: "/api/system",
      stream: "/api/system/stream",
      eval: "/api/eval",
    });
    expect(pelenEndpoints("/x/").eval).toBe("/x/eval");
  });

  it("supplies apiBase to usePelenApi (default /api)", () => {
    let seen: unknown;
    const Probe = () => {
      seen = usePelenApi();
      return null;
    };
    render(() => (
      <PelenApiProvider>
        <Probe />
      </PelenApiProvider>
    ));
    expect(seen).toEqual({ apiBase: "/api" });
  });

  it("reports undefined outside a provider", () => {
    let seen: unknown = "unset";
    const Probe = () => {
      seen = usePelenApi();
      return null;
    };
    render(() => <Probe />);
    expect(seen).toBeUndefined();
  });

  it("feeds createPelenChat's default transport", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    let send!: (text: string) => Promise<void>;
    const Probe = () => {
      send = createPelenChat().send;
      return null;
    };
    render(() => (
      <PelenApiProvider apiBase="/custom">
        <Probe />
      </PelenApiProvider>
    ));
    await send("hi");
    expect(fetchedUrls()[0]).toBe("/custom/chat");
  });

  it("keeps an explicit createPelenChat transport instead of fetching", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    const explicit = vi.fn(async function* () {
      yield { type: "session" as const, sessionId: "s1", messageId: "m1" };
      yield { type: "delta" as const, text: "ok" };
      yield { type: "done" as const, finishReason: "stop" as const };
    });
    let send!: (text: string) => Promise<void>;
    const Probe = () => {
      send = createPelenChat({ transport: explicit }).send;
      return null;
    };
    render(() => (
      <PelenApiProvider apiBase="/custom">
        <Probe />
      </PelenApiProvider>
    ));
    await send("hi");
    expect(explicit).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not fetch AiSettingsPanel or telemetry without a target or provider (backward compat)", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    render(() => (
      <>
        <AiSettingsPanel />
        {(() => {
          createSystemTelemetry();
          return null;
        })()}
      </>
    ));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("feeds AiSettingsPanel and createSystemTelemetry inside a provider; explicit props win", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    const Telemetry = () => {
      createSystemTelemetry();
      return null;
    };
    render(() => (
      <PelenApiProvider apiBase="/p">
        <AiSettingsPanel />
        <AiSettingsPanel endpoint="/explicit" />
        <Telemetry />
      </PelenApiProvider>
    ));
    await waitFor(() => {
      expect(fetchedUrls()).toEqual(
        expect.arrayContaining(["/p/ai/settings", "/explicit", "/p/system/stream"]),
      );
    });
  });

  it("lets AiSettingsPanel apiBase fetch outside a provider", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    render(() => <AiSettingsPanel apiBase="/a" />);
    await waitFor(() => {
      expect(fetchedUrls()).toContain("/a/ai/settings");
    });
  });

  it("lets createSystemTelemetry apiBase stream outside a provider", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    render(() => {
      createSystemTelemetry({ apiBase: "/a" });
      return null;
    });
    await waitFor(() => {
      expect(fetchedUrls()).toContain("/a/system/stream");
    });
  });

  it("resolves createAiSettings() from the provider without fetching until refresh()", async () => {
    vi.stubGlobal("fetch", fetchSpy);
    let controller!: ReturnType<typeof createAiSettings>;
    const Probe = () => {
      controller = createAiSettings();
      return null;
    };
    render(() => (
      <PelenApiProvider apiBase="/p">
        <Probe />
      </PelenApiProvider>
    ));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
    await controller.refresh();
    expect(fetchedUrls()[0]).toBe("/p/ai/settings");
  });

  it("throws TypeError when the provider apiBase contains a query or fragment", () => {
    expect(typeof PelenApiProvider).toBe("function");
    expect(() =>
      render(() => (
        <PelenApiProvider apiBase="/a?x">
          <div />
        </PelenApiProvider>
      )),
    ).toThrow(TypeError);
    expect(() =>
      render(() => (
        <PelenApiProvider apiBase="/a#x">
          <div />
        </PelenApiProvider>
      )),
    ).toThrow(TypeError);
  });
});
