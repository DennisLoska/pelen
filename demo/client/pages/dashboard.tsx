import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader, Skeleton, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
import { createSignal, For, Show } from "solid-js";

const stats = [
  { label: "Requests", value: "1,284", note: "+12%", variant: "success" },
  { label: "Providers", value: "3", note: "Available", variant: "info" },
  { label: "Avg. latency", value: "0.8 s", note: "Stable", variant: "secondary" },
  { label: "Success rate", value: "99.2%", note: "+0.8%", variant: "success" },
] as const;
const bars = [
  { height: 50, color: "var(--chart-0)" }, { height: 75, color: "var(--chart-1)" },
  { height: 62, color: "var(--chart-2)" }, { height: 90, color: "var(--chart-3)" },
  { height: 76, color: "var(--chart-4)" }, { height: 110, color: "var(--chart-5)" },
  { height: 98, color: "var(--chart-6)" }, { height: 128, color: "var(--chart-7)" },
];
const activity = [
  { request: "Documentation search", provider: "Anthropic", latency: "720 ms" },
  { request: "Generate summary", provider: "OpenAI", latency: "930 ms" },
  { request: "Run demo check", provider: "OpenCode Go", latency: "540 ms" },
];

export function Dashboard() {
  const [loading, setLoading] = createSignal(false);
  return (
    <div class="space-y-6">
      <PageHeader title="Dashboard" description="Explore the theme tokens, components and layout with illustrative data." actions={<Switch label="Loading preview" checked={loading()} onChange={setLoading} />} />
      <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <For each={stats}>{stat =>
          <Card>
            <CardHeader><CardDescription>{stat.label}</CardDescription></CardHeader>
            <CardContent class="space-y-3">
              <Show when={!loading()} fallback={<><Skeleton class="h-8 w-24" /><Skeleton class="h-5 w-16" /></>}>
                <div class="text-3xl font-bold tracking-tight">{stat.value}</div><Badge variant={stat.variant}>{stat.note}</Badge>
              </Show>
            </CardContent>
          </Card>
        }</For>
      </div>
      <div class="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Request activity</CardTitle><CardDescription>Eight sample intervals · theme chart colors</CardDescription></CardHeader>
          <CardContent>
            <Show when={!loading()} fallback={<Skeleton class="h-52 w-full" />}>
              <svg role="img" aria-label="Sample activity: eight bars increasing over time" viewBox="0 0 320 160" class="w-full">
                <path d="M8 148H312" stroke="var(--border)" />
                <For each={bars}>{(bar, index) => <rect x={14 + index() * 38} y={148 - bar.height} width="26" height={bar.height} rx="4" fill={bar.color} />}</For>
              </svg>
            </Show>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recent activity</CardTitle><CardDescription>Illustrative requests, not live telemetry</CardDescription></CardHeader>
          <CardContent>
            <Show when={!loading()} fallback={<Skeleton class="h-44 w-full" />}>
              <Table>
                <TableHeader><TableRow><TableHead>Request</TableHead><TableHead>Provider</TableHead><TableHead>Latency</TableHead></TableRow></TableHeader>
                <TableBody><For each={activity}>{row => <TableRow><TableCell>{row.request}</TableCell><TableCell>{row.provider}</TableCell><TableCell class="font-mono">{row.latency}</TableCell></TableRow>}</For></TableBody>
              </Table>
            </Show>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
