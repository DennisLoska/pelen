# ADR-0010: Isomorphic `pelen/system` and Server `pelen/system/server` with Native `execFile` Probes

## Status

Accepted. **Amended by ADR-0014:** the native probe lives in the Host Entry Point `@pelen/kit/system/native` (with `createNativeSystemSampler`); `@pelen/kit/system/server` is Web-standard and `createSystemSampler` requires an explicit `probe`.

## Context

Applications built with `pelen` (such as local AI studios and dashboards) need live CPU, GPU, memory, and disk capacity/I/O telemetry wired end-to-end from OS probes to SolidJS cards and compact `<AppShell>` status strips. Putting OS probes directly into `pelen/chat/server` or `pelen/ui` would mix unrelated concerns or leak Node APIs into browser bundles, while depending on heavy third-party hardware libraries adds transitive risk and shell execution overhead.

## Decision

Introduce two symmetric Entry Points matching `pelen/chat` and `pelen/chat/server`:
- `pelen/system`: zero-dependency isomorphic telemetry types (`SystemSnapshot`), ring-buffer sparkline helpers, byte/throughput formatters, and Fetch/SSE client helpers.
- `pelen/system/server`: an injectable `SystemProbe` seam with a zero-dependency native Node/Bun default (`node:os`, Linux `/proc/*`, `/sys/class/thermal`, `fs.statfs`, macOS `sysctl`/`vm_stat`/`df`, and `execFile("nvidia-smi" | "rocm-smi", ...)` with `shell: false`, static argument lists, bounded timeouts, and cached `ENOENT` fallback), plus `createSystemSampler`, `createSystemHandler`, and `createSystemSSEHandler`.

## Considered Options

- **Require `systeminformation` as a dependency or peer:** rejected to avoid shell-out audit surface, slower cold probes, and extra install friction; callers can still wrap `systeminformation` behind the `SystemProbe` seam.
- **Bundle telemetry into `pelen/chat/server`:** rejected to preserve clean domain separation and avoid polluting `pelen/chat` with hardware types.

## Consequences

- `pelen/ui` imports only browser-safe `pelen/system` and stays free of `node:*` APIs.
- Hostname exposure defaults to off (`includeHostname: false`) and GPU CLI probing is immune to shell injection.
