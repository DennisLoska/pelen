import {
  Badge,
  Button,
  DataTable,
  PageHeader,
  SequenceCard,
  toast,
  type DataTableColumn,
  type SequenceOrientation,
  type SequenceSnapshot,
} from "@pelen/kit/ui";
import { createSignal } from "solid-js";

interface OperationRun {
  id: string;
  pipeline: string;
  provider: string;
  status: "ok" | "running" | "warning" | "failed";
  latencyMs: number;
  tokens: number;
  updatedAt: string;
}

const RUNS: readonly OperationRun[] = [
  { id: "run-901", pipeline: "chat.send + generate_demo_asset", provider: "mock / pelen-mock-1", status: "ok", latencyMs: 312, tokens: 553, updatedAt: "Just now" },
  { id: "run-902", pipeline: "system.stream host probe", provider: "native-probe", status: "running", latencyMs: 18, tokens: 0, updatedAt: "Live" },
  { id: "run-903", pipeline: "chat.send + read_host_telemetry", provider: "anthropic / claude-sonnet-5-5", status: "ok", latencyMs: 740, tokens: 1240, updatedAt: "2m ago" },
  { id: "run-904", pipeline: "structured.extract invoice", provider: "openai / gpt-6.2-sol", status: "warning", latencyMs: 1480, tokens: 2180, updatedAt: "8m ago" },
  { id: "run-905", pipeline: "chat.send + search_pelen_docs", provider: "opencode-go / gpt-6-luna", status: "ok", latencyMs: 495, tokens: 810, updatedAt: "14m ago" },
  { id: "run-906", pipeline: "budget.policy check", provider: "usage-ledger", status: "failed", latencyMs: 92, tokens: 4320, updatedAt: "22m ago" },
];

const PIPELINE_SNAPSHOT: SequenceSnapshot = {
  id: "demo-release-pipeline",
  title: "Full-Stack Agent Verification Pipeline",
  subtitle: "Grouped multi-stage execution with live timing and semantic tones",
  status: "running",
  startedAt: Date.now() - 42_000,
  groups: [
    {
      id: "build-stage",
      label: "Build & Package",
      tone: "ok",
      collapsible: true,
      steps: [
        {
          id: "step-compile",
          label: "Compile 11 pelen subpaths",
          detail: "ai, themes, chat, system, rpc, ui, skills",
          tone: "ok",
          durationMs: 2_840,
          metrics: [
            { label: "entries", value: "11" },
            { label: "errors", value: "0", tone: "ok" },
          ],
        },
        {
          id: "step-tokens",
          label: "Generate 18 theme stylesheets",
          detail: "Core + Omarchy + Editorial CSS custom properties",
          tone: "ok",
          durationMs: 410,
          metrics: [{ label: "palettes", value: "18" }],
        },
      ],
    },
    {
      id: "verify-stage",
      label: "Runtime Verification",
      tone: "running",
      collapsible: true,
      steps: [
        {
          id: "step-trpc",
          label: "Verify Hono + tRPC v11 streaming",
          detail: "chat.send, sessions CRUD, system.stream",
          tone: "running",
          startedAt: Date.now() - 14_000,
          metrics: [{ label: "transport", value: "httpBatchStreamLink" }],
        },
        {
          id: "step-a11y",
          label: "Run vitest-axe accessibility audit",
          detail: "Keyboard navigation, ARIA landmarks & contrast",
          tone: "pending",
        },
      ],
    },
  ],
};

const statusBadgeVariant = (status: OperationRun["status"]): "success" | "info" | "warning" | "destructive" => {
  switch (status) {
    case "ok":
      return "success";
    case "running":
      return "info";
    case "warning":
      return "warning";
    case "failed":
      return "destructive";
  }
};

export function Operations() {
  const [orientation, setOrientation] = createSignal<SequenceOrientation>("vertical");

  const columns: DataTableColumn<OperationRun>[] = [
    { key: "id", header: "Run ID", sortable: true, width: "110px", cell: row => <span class="font-mono text-xs">{row.id}</span> },
    { key: "pipeline", header: "Pipeline", sortable: true },
    { key: "provider", header: "Provider / Route", sortable: true, cell: row => <span class="font-mono text-xs text-muted-foreground">{row.provider}</span> },
    {
      key: "status",
      header: "Status",
      sortable: true,
      cell: row => <Badge variant={statusBadgeVariant(row.status)}>{row.status}</Badge>,
    },
    {
      key: "latencyMs",
      header: "Latency",
      align: "right",
      sortable: true,
      cell: row => <span class="font-mono text-xs tabular-nums">{row.latencyMs} ms</span>,
    },
    {
      key: "tokens",
      header: "Tokens",
      align: "right",
      sortable: true,
      cell: row => <span class="font-mono text-xs tabular-nums">{row.tokens.toLocaleString()}</span>,
    },
    { key: "updatedAt", header: "Updated", align: "right", hideOnMobileCard: true },
  ];

  return (
    <div class="space-y-6">
      <PageHeader
        title="Operations"
        description="Inspect multi-stage pipelines with SequenceCard and filterable run history with DataTable."
        actions={
          <div class="flex items-center gap-2" role="group" aria-label="Sequence orientation">
            <Button
              size="sm"
              variant={orientation() === "vertical" ? "default" : "outline"}
              aria-pressed={orientation() === "vertical"}
              onClick={() => setOrientation("vertical")}
            >
              Vertical
            </Button>
            <Button
              size="sm"
              variant={orientation() === "horizontal" ? "default" : "outline"}
              aria-pressed={orientation() === "horizontal"}
              onClick={() => setOrientation("horizontal")}
            >
              Horizontal
            </Button>
          </div>
        }
      />

      <SequenceCard snapshot={PIPELINE_SNAPSHOT} orientation={orientation()} />

      <section class="space-y-3">
        <div>
          <h2 class="text-base font-semibold">Recent Runs</h2>
          <p class="text-sm text-muted-foreground">Sortable, searchable, sticky-header DataTable with density toggle and stacked mobile cards.</p>
        </div>
        <DataTable
          rows={RUNS}
          columns={columns}
          getRowId={row => row.id}
          searchable
          searchPlaceholder="Filter runs by pipeline, provider, or status..."
          densityToggle
          stickyHeader
          responsive="stack"
          onRowClick={row => toast({
            title: `${row.id} — ${row.pipeline}`,
            description: `${row.provider} · ${row.latencyMs} ms`,
            variant: "info",
          })}
        />
      </section>
    </div>
  );
}
