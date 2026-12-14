import { createMemo, createSignal, For, Show } from "solid-js";
import { safeMediaUrl } from "@pelen/kit/chat";
import {
  BarChart, Button, CompareBar, IconRefresh, IconSparkles, ImageViewer, MediaCard, SequenceCard,
} from "@pelen/kit/ui";
import type { AiDailyBriefingResponse, TodoStatus } from "../../shared/types.ts";
import { ActivityLog, statusLabels } from "../components/TaskDetails.tsx";
import { attempt, trpc, type Workspace } from "../lib/trpc.ts";

const countDelta = (delta: number) => delta.toLocaleString(undefined, { signDisplay: "exceptZero" });

interface Props {
  store: Workspace;
  inspect: (id: string) => void;
}

function Briefing(props: Props) {
  const [briefing, setBriefing] = createSignal<AiDailyBriefingResponse>();
  const [busy, setBusy] = createSignal(false);
  async function generate() {
    setBusy(true);
    const result = await attempt(() => trpc.aiActions.dailyBriefing.mutate());
    if (result) setBriefing(result);
    setBusy(false);
  }
  return (
    <section class="panel capture grid gap-4">
      <div class="page-heading">
        <h2 class="panel-heading"><IconSparkles class="text-primary" />AI Daily Briefing</h2>
        <Button onClick={generate} loading={busy()}>{briefing() ? "Refresh briefing" : "Generate briefing"}</Button>
      </div>
      <Show when={briefing()} fallback={<p class="text-sm text-muted-foreground">Choose where to start based on deadlines, priorities and available effort.</p>}>{report =>
        <div class="grid gap-4 xl:grid-cols-2">
          <div class="grid content-start gap-3">
            <h3 class="text-xl font-semibold">{report().headline}</h3>
            <p class="text-sm">{report().summary}</p>
            <For each={report().focus}>{item =>
              <button class="text-left text-sm font-medium underline underline-offset-4" onClick={() => props.inspect(item.todoId)}>
                {props.store.find(item.todoId)?.title ?? "Task unavailable"}
              </button>
            }</For>
            <For each={report().risks}>{risk => <p class="text-sm"><strong>Risk</strong> · {risk}</p>}</For>
            <For each={report().suggestions}>{suggestion => <p class="text-sm text-muted-foreground">{suggestion}</p>}</For>
          </div>
          <Show when={report().focus.length}>
            <SequenceCard orientation="vertical" snapshot={{
              title: "Focus schedule", status: "pending",
              steps: report().focus.map(item => ({
                id: item.todoId, label: props.store.find(item.todoId)?.title ?? "Task unavailable", detail: item.reason, tone: "pending",
              })),
            }} />
          </Show>
        </div>
      }</Show>
    </section>
  );
}

function Velocity() {
  const [revision, setRevision] = createSignal(0);
  const [open, setOpen] = createSignal(false);
  const image = createMemo(() => ({
    id: "velocity", kind: "image" as const, title: "Completion velocity",
    url: safeMediaUrl("/api/artifacts/velocity.png?v=" + revision(), { allowBlob: false })!,
    alt: "Tasks completed per day over the past 14 days", downloadName: "velocity.png",
  }));
  return (
    <section class="panel grid content-start gap-3">
      <div class="page-heading">
        <h2 class="panel-heading">Last 14 days</h2>
        <Button variant="outline" size="sm" onClick={() => setRevision(value => value + 1)}><IconRefresh size={14} />Refresh</Button>
      </div>
      <MediaCard item={image()} onOpen={() => setOpen(true)} />
      <ImageViewer images={[image()]} open={open()} onOpenChange={setOpen} />
    </section>
  );
}

export function InsightsView(props: Props) {
  const energy = (level: "high" | "low") => props.store.todos().filter(t =>
    t.status !== "done" && t.status !== "archived" && t.energyLevel === level).length;
  return (
    <div class="workspace">
      <header class="page-heading"><h1>Insights</h1></header>
      <Briefing {...props} />
      <Show when={props.store.analytics()}>{stats =>
        <div class="grid gap-4 xl:grid-cols-2">
          <section class="panel">
            <BarChart title="Tasks by status" data={Object.entries(stats().byStatus).map(([id, value], i) => ({
              id, label: statusLabels[id as TodoStatus], value, color: "var(--chart-" + i + ")",
            }))} />
          </section>
          <section class="panel">
            <BarChart title="Tasks by priority" data={Object.entries(stats().byPriority).map(([id, value], i) => ({
              id, label: id.toUpperCase(), value, color: "var(--chart-" + (i + 2) + ")",
            }))} />
          </section>
          <section class="panel grid content-start gap-6">
            <h2 class="panel-heading">Workload balance</h2>
            <CompareBar formatDelta={countDelta} label={stats().completed + " completed vs " + stats().active + " open"}
              delta={stats().completed - stats().active} maxAbsDelta={Math.max(1, stats().completed + stats().active)} />
            <CompareBar formatDelta={countDelta} label={energy("high") + " high vs " + energy("low") + " low energy tasks"}
              delta={energy("high") - energy("low")} maxAbsDelta={Math.max(1, energy("high") + energy("low"))} invertTone />
          </section>
          <Velocity />
        </div>
      }</Show>
      <section class="panel">
        <h2 class="panel-heading mb-2">Recent activity & AI diffs</h2>
        <ActivityLog events={props.store.activity().slice(0, 12)} />
      </section>
    </div>
  );
}
