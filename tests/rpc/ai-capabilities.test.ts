import { describe, expect, it, vi } from "vitest";
import { createAiSettingsService, memoryLadderStore, type AiSettingsService } from "../../src/chat/server/index.js";
import {
  AiCapabilityLadderWriteSchema,
  AiSettingsSnapshotSchema,
  trpcAiSettingsClient,
  type AiSettingsTrpcClientLike,
} from "../../src/rpc/index.js";
import { createAiSettingsTrpcRouter, createPelenRouter, createPelenTrpc } from "../../src/rpc/server/index.js";
import {
  brokenStore, capabilityRouter, capabilityService, large, listen, sketch, small, twin,
} from "../chat/server/capability-fixtures.js";

function callerFor(service: AiSettingsService) {
  const trpc = createPelenTrpc();
  return createPelenRouter({ aiSettings: createAiSettingsTrpcRouter({ service, trpc }) }, trpc).createCaller({});
}

describe("aiSettings.capabilities procedures", () => {
  it("saves, lists and refreshes without losing snapshot fields", async () => {
    const service = capabilityService();
    const { capabilities } = callerFor(service).aiSettings;
    const saved = await capabilities.save({ capability: "embedding", expectedRevision: "0", routes: [twin, small] });
    expect(saved).toEqual(await service.get(undefined));
    expect(saved.capabilities!.embedding!.ladder!.saved).toEqual([twin, small]);

    const input = { capability: "embedding", provider: "alpha" } as const;
    const listed = await capabilities.models(input);
    expect(listed).toEqual(await service.capabilities!.models(undefined, "embedding", "alpha"));
    expect(listed.models[0]).toMatchObject({ space: small.model, dimensions: 64 });
    expect(await capabilities.refreshModels(input)).toEqual(listed);
  });

  it("keeps the transcription ladder in voiceSettings", async () => {
    const saved = await callerFor(capabilityService()).aiSettings.capabilities.save({
      capability: "transcription", expectedRevision: "0", routes: [listen],
    });
    expect(saved.voiceSettings).toMatchObject({ effective: listen, ladderSettings: { saved: [listen] } });
  });

  it("maps errors to safe tRPC codes", async () => {
    const write = { capability: "embedding", expectedRevision: "0", routes: null } as const;
    const save = (service: AiSettingsService, input: Parameters<ReturnType<typeof callerFor>["aiSettings"]["capabilities"]["save"]>[0]) =>
      callerFor(service).aiSettings.capabilities.save(input);
    const without = createAiSettingsService({ router: capabilityRouter() });
    await expect(save(without, write)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const imageOnly = capabilityService({ capabilityLadders: { image: memoryLadderStore() } });
    await expect(save(imageOnly, write)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(save(capabilityService(), { ...write, expectedRevision: "9" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(save(capabilityService(), { ...write, routes: [small, large] })).rejects.toMatchObject({
      code: "BAD_REQUEST", message: "All embedding steps must share one Embedding Space.",
    });
    const broken = capabilityService({ capabilityLadders: { embedding: brokenStore().store } });
    const failure: unknown = await save(broken, write).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect((failure as Error).message).not.toContain("SECRET");
  });

  it("rejects invalid input before the service runs", async () => {
    const service = capabilityService();
    const save = vi.spyOn(service.capabilities!, "save");
    const { capabilities } = callerFor(service).aiSettings;
    for (const input of [
      { capability: "chat", expectedRevision: "0", routes: null },
      { capability: "image", expectedRevision: "0", routes: [] },
      { capability: "image", expectedRevision: "0", routes: [sketch, sketch] },
      { capability: "image", expectedRevision: "0", routes: null, extra: 1 },
    ]) {
      expect(AiCapabilityLadderWriteSchema.safeParse(input).success).toBe(false);
      await expect(capabilities.save(input as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(capabilities.models({ capability: "image", provider: " beta" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(save).not.toHaveBeenCalled();
  });
});

describe("schemas and client", () => {
  it("parses real snapshots losslessly, with and without capabilities", async () => {
    const legacy = await createAiSettingsService({ router: capabilityRouter() }).get(undefined);
    expect(AiSettingsSnapshotSchema.parse(legacy)).toEqual(legacy);
    const full = await capabilityService().get(undefined);
    expect(AiSettingsSnapshotSchema.parse(full)).toEqual(full);
    const degraded = await capabilityService({ capabilityLadders: { embedding: brokenStore().store } }).get(undefined);
    expect(AiSettingsSnapshotSchema.parse(degraded)).toEqual(degraded);
  });

  it("adapts the procedures and omits the sub-client when they are absent", async () => {
    const save = vi.fn(async () => ({}) as never);
    const query = vi.fn(async () => ({}) as never);
    const refresh = vi.fn(async () => ({}) as never);
    const base = { get: { query: vi.fn() }, setOverride: { mutate: vi.fn() }, resetOverride: { mutate: vi.fn() } };
    const like = {
      aiSettings: { ...base, capabilities: { save: { mutate: save }, models: { query }, refreshModels: { mutate: refresh } } },
    } as unknown as AiSettingsTrpcClientLike;
    const client = trpcAiSettingsClient(like).capabilities!;
    const { signal } = new AbortController();
    const write = { capability: "image", expectedRevision: "0", routes: null } as const;
    await client.save(write, signal);
    await client.models("image", "beta");
    await client.refreshModels("image", "beta", signal);
    expect(save).toHaveBeenCalledWith(write, { signal });
    expect(query).toHaveBeenCalledWith({ capability: "image", provider: "beta" }, undefined);
    expect(refresh).toHaveBeenCalledWith({ capability: "image", provider: "beta" }, { signal });
    expect(trpcAiSettingsClient({ aiSettings: base } as unknown as AiSettingsTrpcClientLike)).not.toHaveProperty("capabilities");
  });
});
