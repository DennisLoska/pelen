import type { UsageService } from "../../../src/chat/server/usage-service.js";
import type { UsageSnapshot, UsageSnapshotQuery } from "../../../src/chat/usage.js";

/** Recorded call passed to a stub {@link UsageService}. */
export interface UsageServiceCall<Ctx> {
  ctx: Ctx;
  query: UsageSnapshotQuery | undefined;
}

/** Creates a stub {@link UsageService} that records each `get` call and returns `snapshot`. */
export function stubUsageService<Ctx = undefined>(snapshot: UsageSnapshot): {
  service: UsageService<Ctx>;
  calls: UsageServiceCall<Ctx>[];
} {
  const calls: UsageServiceCall<Ctx>[] = [];
  const service: UsageService<Ctx> = {
    async get(ctx, query) {
      calls.push({ ctx, query });
      return snapshot;
    },
  };
  return { service, calls };
}
