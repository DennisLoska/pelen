import { describe, expect, it } from "vitest";
import { memoryDisabledModelStore } from "../../../src/chat/server/index.js";

const route = { provider: "alpha", model: "alpha-live" };

describe("memoryDisabledModelStore", () => {
  it("disables and re-enables models idempotently", async () => {
    const store = memoryDisabledModelStore();
    await store.setDisabled(undefined, route, true);
    await store.setDisabled(undefined, route, true);
    expect(await store.list(undefined)).toEqual([route]);
    await store.setDisabled(undefined, route, false);
    await store.setDisabled(undefined, route, false);
    expect(await store.list(undefined)).toEqual([]);
  });

  it("does not expose its internal state", async () => {
    const store = memoryDisabledModelStore();
    await store.setDisabled(undefined, route, true);
    const listed = await store.list(undefined);
    (listed[0] as { model: string }).model = "changed";
    expect(await store.list(undefined)).toEqual([route]);
  });
});
