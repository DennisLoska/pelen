import { For, Show } from "solid-js";
import { Badge, DiffView, IconClock, SequenceCard } from "@pelen/kit/ui";
import type { AiPlanStep, Todo, TodoActivity, TodoPriority, TodoStatus } from "../../shared/types.ts";

export const statusLabels = {
  inbox: "Inbox", todo: "To do", in_progress: "In progress", review: "Review", done: "Done", archived: "Archived",
} satisfies Record<TodoStatus, string>;
export const priorities = ["p0", "p1", "p2", "p3"] as const;

export function Priority(props: { value: TodoPriority }) {
  const tones = { p0: "destructive", p1: "warning", p2: "info", p3: "secondary" } as const;
  return <Badge variant={tones[props.value]}>{props.value.toUpperCase()}</Badge>;
}

export function TaskMeta(props: { task: Pick<Todo, "tags" | "estimateMinutes" | "dueDate"> }) {
  return (
    <Show when={props.task.tags.length || props.task.estimateMinutes || props.task.dueDate}>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <For each={props.task.tags}>{tag => <span class="max-w-full truncate">#{tag}</span>}</For>
        <Show when={props.task.estimateMinutes}>
          <span class="inline-flex items-center gap-1"><IconClock size={12} />{props.task.estimateMinutes}m</span>
        </Show>
        <Show when={props.task.dueDate}>{date =>
          <time dateTime={date()} title={date()}>Due {new Date(date() + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>
        }</Show>
      </div>
    </Show>
  );
}

export function Plan(props: { title: string; summary?: string | null; steps: AiPlanStep[] }) {
  return (
    <Show when={props.steps.length}>
      <SequenceCard orientation="vertical" snapshot={{
        title: props.title, subtitle: props.summary ?? undefined, status: "pending",
        steps: props.steps.map(step => ({
          ...step, tone: step.tone === "success" ? "ok" : step.tone === "error" ? "failed" : step.tone,
          metrics: step.estimateMinutes ? [{ label: "Estimate", value: step.estimateMinutes + "m" }] : undefined,
        })),
      }} />
    </Show>
  );
}

export function Changes(props: { before: unknown; after: unknown }) {
  return (
    <DiffView
      format="json"
      mode="unified"
      before={JSON.stringify(props.before ?? null, null, 2) ?? ""}
      after={JSON.stringify(props.after ?? null, null, 2) ?? ""}
    />
  );
}

export function ActivityLog(props: { events: TodoActivity[] }) {
  return (
    <div class="divide-y divide-border">
      <For each={props.events} fallback={<p class="py-3 text-sm text-muted-foreground">No activity yet.</p>}>
        {event => (
          <details class="py-3 text-sm">
            <summary>
              <Badge variant={event.actor === "ai" ? "info" : "outline"}>{event.actor === "ai" ? "AI" : "You"}</Badge>
              <span class="ml-2 font-medium break-words">{event.action} · {String(event.after?.title ?? event.before?.title ?? "Task")}</span>
              <time class="mt-1 block text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString()}</time>
            </summary>
            <div class="mt-3 grid min-w-0 gap-2">
              <Show when={event.note}><p>{event.note}</p></Show>
              <Changes before={event.before} after={event.after} />
            </div>
          </details>
        )}
      </For>
    </div>
  );
}
