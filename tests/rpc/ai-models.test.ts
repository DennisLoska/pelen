import { describe, expect, it, vi } from "vitest";
import type { AiSettingsSnapshot } from "../../src/chat/protocol.js";
import { AiSettingsError, type AiModelsService, type AiSettingsService } from "../../src/chat/server/index.js";
import {
  AiModelEnabledWriteSchema,
  AiModelSettingsSchema,
  AiSettingsSnapshotSchema,
  createPelenClient,
  trpcAiSettingsClient,
  type AiSettingsTrpcClientLike,
} from "../../src/rpc/index.js";
import {
  createAiSettingsTrpcRouter,
  createPelenFetchHandler,
  createPelenRouter,
} from "../../src/rpc/server/index.js";

interface UserCtx { userId: string }

const modelSettings = {
  editable: true,
  disabled: [{ provider: "alpha", model: "alpha-old" }],
  inUse: [{ provider: "alpha", model: "alpha-1", usedBy: "ladder" as const }],
};
const snapshot: AiSettingsSnapshot = {
  source: "defaults", effective: null, override: null, ladder: ["alpha"],
  providers: [{ id: "alpha", state: "ready" }], catalog: [], quickPicks: [], modelSettings,
  updatedAt: "2025-02-03T04:05:06.000Z",
};
const inventory = {
  provider: "alpha",
  models: [{ provider: "alpha", model: "alpha-1", capabilities: [], source: "live" as const }],
  issues: [],
  checkedAt: null,
};
const write = { provider: "alpha", model: "alpha-live", enabled: false };

function stack(
  models?: Partial<AiModelsService<UserCtx>>,
  setOverride: AiSettingsService<UserCtx>["setOverride"] = async () => snapshot,
) {
  const service: AiSettingsService<UserCtx> = {
    get: async () => snapshot,
    setOverride,
    resetOverride: async () => snapshot,
    ...(models === undefined ? {} : {
      models: { editable: true, list: async () => inventory, setEnabled: async () => snapshot, ...models },
    }),
  };
  const router = createPelenRouter({ aiSettings: createAiSettingsTrpcRouter({ service }) });
  const handler = createPelenFetchHandler({
    router, endpoint: "/api/trpc", createContext: (): UserCtx => ({ userId: "alice" }),
  });
  const client = createPelenClient<typeof router>({
    url: "http://local/api/trpc",
    fetch: (input, init) => handler(new Request(input, init)),
  });
  return trpcAiSettingsClient(client);
}

describe("AI model settings RPC", () => {
  it("validates model settings and strict writes", () => {
    expect(AiModelSettingsSchema.parse(modelSettings)).toEqual(modelSettings);
    expect(AiSettingsSnapshotSchema.parse(snapshot).modelSettings).toEqual(modelSettings);
    expect(AiModelEnabledWriteSchema.safeParse(write).success).toBe(true);
    for (const bad of [
      { ...write, extra: 1 }, { ...write, provider: " alpha" }, { ...write, enabled: "no" }, { provider: "alpha" },
    ]) {
      expect(AiModelEnabledWriteSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("lists, refreshes and updates models", async () => {
    const list = vi.fn<AiModelsService<UserCtx>["list"]>(async () => inventory);
    const setEnabled = vi.fn<AiModelsService<UserCtx>["setEnabled"]>(async () => snapshot);
    const ai = stack({ list, setEnabled });
    expect(await ai.models!.list("alpha")).toEqual(inventory);
    await ai.models!.refresh("alpha");
    expect(list.mock.calls.map((call) => call[2]?.refresh === true)).toEqual([false, true]);
    expect((await ai.models!.setEnabled(write)).modelSettings).toEqual(modelSettings);
    expect(setEnabled).toHaveBeenCalledWith({ userId: "alice" }, write, expect.any(AbortSignal));
  });

  it("answers NOT_FOUND when unavailable or read-only", async () => {
    await expect(stack().models!.list("alpha")).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    const readOnly = stack({ editable: false });
    await expect(readOnly.models!.list("alpha")).resolves.toEqual(inventory);
    await expect(readOnly.models!.setEnabled(write)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it.each([
    ["model_in_use", 409, "CONFLICT"],
    ["model_disabled", 400, "BAD_REQUEST"],
    ["unavailable", 503, "SERVICE_UNAVAILABLE"],
  ] as const)("maps %s", async (code, status, expected) => {
    const fail = async () => { throw new AiSettingsError(code, "Safe message.", status, new Error("sk-SECRET")); };
    const ai = stack({ setEnabled: fail }, fail);
    for (const call of [ai.models!.setEnabled(write), ai.save({ provider: "alpha", model: "alpha-live" })]) {
      await expect(call).rejects.toMatchObject({ message: "Safe message.", data: { code: expected } });
    }
  });

  it("forwards signals and omits models for legacy clients", async () => {
    const legacy = {
      get: { query: async () => snapshot },
      setOverride: { mutate: async () => snapshot },
      resetOverride: { mutate: async () => snapshot },
    };
    const models = {
      list: { query: vi.fn(async () => inventory) },
      refresh: { mutate: vi.fn(async () => inventory) },
      setEnabled: { mutate: vi.fn(async () => snapshot) },
    };
    const client: AiSettingsTrpcClientLike = { aiSettings: { ...legacy, models } };
    const ai = trpcAiSettingsClient(client);
    const { signal } = new AbortController();
    await ai.models!.list("alpha", signal);
    await ai.models!.refresh("alpha", signal);
    await ai.models!.setEnabled(write, signal);
    expect(models.list.query).toHaveBeenCalledWith({ provider: "alpha" }, { signal });
    expect(models.refresh.mutate).toHaveBeenCalledWith({ provider: "alpha" }, { signal });
    expect(models.setEnabled.mutate).toHaveBeenCalledWith(write, { signal });
    expect(trpcAiSettingsClient({ aiSettings: legacy }).models).toBeUndefined();
  });
});
