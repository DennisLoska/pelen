import { createSignal, For, onMount, Show } from "solid-js";
import {
  Badge, Button, CpuCard, DataTable, DiskCard, formatBytes, GpuCard, IconDatabase, IconRefresh, RamCard,
  SystemStatusStrip, type SystemTelemetryController,
} from "@pelen/kit/ui";
import type { Workspace } from "../lib/trpc.ts";

export function SystemView(props: { store: Workspace; telemetry: SystemTelemetryController }) {
  const [busy, setBusy] = createSignal(false);
  async function refresh() {
    setBusy(true);
    await props.store.refreshMeta();
    setBusy(false);
  }
  onMount(() => void refresh());
  return (
    <div class="workspace">
      <header class="page-heading"><h1>System</h1></header>
      <SystemStatusStrip telemetry={props.telemetry} variant="bar" />
      <Show when={props.telemetry.error()}>{error =>
        <p role="alert" class="text-destructive">{error().message}</p>
      }</Show>
      <div class="grid gap-4 lg:grid-cols-2">
        <CpuCard telemetry={props.telemetry} /><RamCard telemetry={props.telemetry} />
        <GpuCard telemetry={props.telemetry} /><DiskCard telemetry={props.telemetry} />
      </div>
      <Show when={props.store.meta()}>{meta => <>
        <section class="panel grid gap-4">
          <div class="page-heading">
            <h2 class="panel-heading"><IconDatabase />SQLite database</h2>
            <Button size="sm" variant="outline" loading={busy()} onClick={refresh}><IconRefresh />Refresh</Button>
          </div>
          <div class="controls text-sm">
            <code class="break-all">{meta().dbStats.dbPath}</code>
            <Badge variant="secondary">{formatBytes(meta().dbStats.fileSizeBytes)}</Badge>
            <Badge variant="outline">{meta().dbStats.tables.length} tables</Badge>
          </div>
          <DataTable rows={meta().dbStats.tables} getRowId={row => row.name} density="compact"
            columns={[
              { key: "name", header: "Table", sortable: true },
              { key: "rowCount", header: "Rows", sortable: true, align: "right" },
            ]} />
        </section>
        <section class="grid gap-4">
          <h2 class="panel-heading">Pelen capability spectrum</h2>
          <div class="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
            <For each={meta().pelenEntryPoints}>{entry =>
              <article class="panel grid content-start gap-2">
                <div class="controls justify-between"><span class="eyebrow">{entry.category}</span><Badge variant="success">Active</Badge></div>
                <h3 class="font-mono text-sm font-medium break-all">{entry.entryPoint}</h3>
                <p class="text-sm text-muted-foreground">{entry.summary}</p>
              </article>
            }</For>
          </div>
        </section>
      </>}</Show>
    </div>
  );
}
