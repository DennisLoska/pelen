/**
 * Isomorphic system telemetry: System Snapshot types, formatters, a rolling telemetry history,
 * and System Telemetry Clients for JSON snapshots and live SSE streams.
 *
 * @remarks Runs in browsers, Node and edge runtimes with no dependencies. Pair it with the
 * handlers in `@pelen/kit/system/server`.
 *
 * @packageDocumentation
 */

export type {
  CpuTelemetry,
  DiskTelemetry,
  GpuTelemetry,
  GpuVendor,
  MemoryTelemetry,
  SystemSnapshot,
  SystemTelemetryClient,
  TelemetryHistory,
} from "./types.js";
export { createTelemetryHistory } from "./history.js";
export { formatBytesPerSec, formatGib, formatPercent, formatTempC } from "./format.js";
export {
  fetchSystemSnapshot,
  sseSystemTelemetryClient,
  type SseSystemTelemetryClientOptions,
} from "./client.js";
export { systemEndpoints, type SystemEndpoints } from "./endpoints.js";
