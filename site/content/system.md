# System Telemetry

`@pelen/kit/system` and `@pelen/kit/system/server` provide live host hardware telemetry — CPU utilization and per-core load, memory and swap breakdown, NVIDIA/AMD GPU metrics, and per-mount disk throughput — behind clean, Fetch-standard HTTP and SSE handlers with matching SolidJS UI cards.

## Entry Points

| Entry Point | Runs on | Exports |
| --- | --- | --- |
| `@pelen/kit/system` | Browser and server | `SystemSnapshot`, `SystemTelemetryClient`, `createTelemetryHistory`, `fetchSystemSnapshot`, `sseSystemTelemetryClient`, `formatPercent`, `formatGib`, `formatBytesPerSec`, `formatTempC`. |
| `@pelen/kit/system/server` | Node, Bun, Deno | `createSystemSampler({ probe })`, `createSystemHandler`, `createSystemSSEHandler`. |
| `@pelen/kit/system/native` | Node 22.13+, Bun, Deno | `createNativeSystemProbe`, `createNativeSystemSampler`. |

## Server setup

`createNativeSystemProbe()` from `@pelen/kit/system/native` reads CPU, memory, disk, and optional GPU telemetry without spawning a shell (`shell: false`, bounded timeouts and output buffers). `createNativeSystemSampler()` wraps it in `createSystemSampler()` to coalesce concurrent requests and enforce a minimum sampling interval. To use a different telemetry source, provide a `SystemProbe` to `createSystemSampler({ probe })`:

```ts
import { createSystemHandler, createSystemSSEHandler } from "@pelen/kit/system/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";

const sampler = createNativeSystemSampler({
  minIntervalMs: 1000,
  includeHostname: false, // omitted by default for privacy
  enableGpu: true,
});

export const handleSystemSnapshot = createSystemHandler({
  sampler,
  authorize: async (req) => Boolean(req.headers.get("authorization")),
});

export const handleSystemStream = createSystemSSEHandler({
  sampler,
  intervalMs: 2000,
  heartbeatMs: 15_000,
  authorize: async (req) => Boolean(req.headers.get("authorization")),
});
```

Both `createSystemHandler` and `createSystemSSEHandler` return Fetch-standard `(req: Request) => Promise<Response>` handlers that work directly in Hono, Bun, Deno, or Node's Fetch adapters.

## Client & SSE transport

Consume the SSE stream (or single-shot JSON endpoint) from any browser or server client using `sseSystemTelemetryClient`:

```ts
import { sseSystemTelemetryClient } from "@pelen/kit/system";

const client = sseSystemTelemetryClient("/api/system/stream", {
  snapshotEndpoint: "/api/system",
});

const latest = await client.snapshot();
console.log(latest.cpu.usagePercent, latest.memory.usedBytes);
```

## SolidJS UI components

Wire `createSystemTelemetry` from `@pelen/kit/ui` directly into `<SystemStatusStrip>`, `<CpuCard>`, `<RamCard>`, `<GpuCard>`, and `<DiskCard>`:

```tsx
import {
  CpuCard,
  DiskCard,
  GpuCard,
  RamCard,
  SystemStatusStrip,
  createSystemTelemetry,
} from "@pelen/kit/ui";

export function HostMonitor() {
  const telemetry = createSystemTelemetry({
    sseEndpoint: "/api/system/stream",
    endpoint: "/api/system",
    historyLength: 60,
  });

  return (
    <div class="grid gap-4">
      <SystemStatusStrip telemetry={telemetry} variant="bar" />
      <div class="grid gap-4 md:grid-cols-2">
        <CpuCard telemetry={telemetry} />
        <RamCard telemetry={telemetry} />
        <GpuCard telemetry={telemetry} />
        <DiskCard telemetry={telemetry} />
      </div>
    </div>
  );
}
```

You can also pass a tRPC-backed client via `trpcSystemTelemetryClient(trpc)` from `@pelen/kit/rpc` as `createSystemTelemetry({ client })`.

## `SystemSnapshot` shape

```ts
import type { SystemSnapshot } from "@pelen/kit/system";
```

- `timestamp`: Unix epoch milliseconds.
- `platform`: OS identifier (`"linux"`, `"darwin"`, `"win32"`).
- `hostname?`: Omitted unless `includeHostname: true` is opted into on the server.
- `uptimeSec`: Host uptime in seconds.
- `cpu`: `{ usagePercent, cores, loadAvg, temperatureC?, model? }`.
- `memory`: `{ totalBytes, usedBytes, freeBytes, cachedBytes, swapTotalBytes, swapUsedBytes }`.
- `gpus`: Array of `{ index, name, vendor, utilizationPercent, vramUsedBytes, vramTotalBytes, temperatureC?, powerWatts?, powerLimitWatts?, fanPercent? }`.
- `disks`: Array of `{ mount, device?, fsType?, totalBytes, usedBytes, availableBytes, readBytesPerSec?, writeBytesPerSec?, iops? }`.

## Security & hygiene

- Hostnames are omitted by default (`includeHostname: false`) so public telemetry endpoints do not leak machine names.
- Always pass an `authorize` callback on internet-facing deployments.
- All GPU/OS probes execute via `execFile` with `shell: false` and strict timeouts — never shell interpolation.
