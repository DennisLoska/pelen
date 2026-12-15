import { For, Show } from "solid-js";
import type { CustomPart } from "@pelen/kit/chat";
import { Badge, Button, IconCheck, ProgressBar, type ChatRendererMap } from "@pelen/kit/ui";
import type { AiPlanStep, AiTriageResponse, Todo, TodoAnalytics } from "../../shared/types.ts";
import type { Workspace } from "../lib/trpc.ts";
import { Changes, Plan, Priority, statusLabels, TaskMeta } from "./TaskDetails.tsx";

export function createPelenlothRenderers(
  store: Workspace,
  streaming: (messageId: string) => boolean,
  applied: (id: string) => boolean,
): ChatRendererMap<CustomPart> {
  const finished = (task: Todo) => (store.find(task.id) ?? task).status === "done";
  return {
    "pelenloth.todo-card": (part, ctx) => {
      const data = () => part.data as { todo: Todo };
      const todo = () => store.find(data().todo.id) ?? data().todo;
      const act = (name: string) => ctx.act({ name, data: todo().id });
      return (
        <div class="panel grid gap-3">
          <div class="controls"><Priority value={todo().priority} /><Badge variant="outline">{statusLabels[todo().status]}</Badge></div>
          <strong>{todo().title}</strong>
          <TaskMeta task={todo()} />
          <div class="controls">
            <Button size="sm" onClick={() => act("open-todo")}>Open task</Button>
            <Button size="sm" variant="outline" disabled={store.busy(todo().id)} onClick={() => act("breakdown-todo")}>Break down</Button>
            <Show when={!finished(todo())}>
              <Button size="sm" variant="ghost" disabled={store.busy(todo().id)} onClick={() => act("complete-todo")}>Complete</Button>
            </Show>
          </div>
        </div>
      );
    },
    "pelenloth.todo-list": (part, ctx) => {
      const data = () => part.data as { title: string; total: number; todos: Todo[] };
      return (
        <div class="panel divide-y divide-border">
          <h3 class="pb-2 font-semibold">{data().title} · {data().total}</h3>
          <For each={data().todos}>{task =>
            <div class="flex items-center gap-2 py-2">
              <Priority value={task.priority} />
              <button class="min-w-0 flex-1 text-left break-words hover:underline" onClick={() => ctx.act({ name: "open-todo", data: task.id })}>{task.title}</button>
              <Button size="sm" variant="ghost" aria-label={"Complete " + task.title} disabled={finished(task) || store.busy(task.id)}
                onClick={() => ctx.act({ name: "complete-todo", data: task.id })}><IconCheck /></Button>
            </div>
          }</For>
        </div>
      );
    },
    "pelenloth.todo-diff": part => {
      const data = () => part.data as { title: string; before: Todo; after: Todo };
      return <div class="grid min-w-0 gap-2"><strong>{data().title}</strong><Changes before={data().before} after={data().after} /></div>;
    },
    "pelenloth.triage-plan": (part, ctx) => {
      const data = () => part.data as AiTriageResponse & { summary: string; applied: boolean };
      const done = () => data().applied || applied(part.id);
      return (
        <div class="panel grid gap-3">
          <strong>{data().summary}</strong>
          <For each={data().changes}>{change =>
            <div class="grid gap-1 border-t border-border pt-2 text-sm">
              <span class="font-medium">{store.find(change.todoId)?.title ?? change.todoId}</span>
              <span class="text-muted-foreground">{change.reason}</span>
              <dl class="grid gap-1">
                <For each={Object.entries(change.patch)}>{([key, value]) =>
                  <div class="flex flex-wrap gap-2">
                    <dt class="text-muted-foreground">{key.replace(/[A-Z]/g, letter => " " + letter.toLowerCase())}</dt>
                    <dd class="break-words">{Array.isArray(value) ? value.join(", ") :
                      key === "projectId" && typeof value === "string" ? store.project(value)?.name ?? value :
                      String(value ?? "None").replaceAll("_", " ")}</dd>
                  </div>
                }</For>
              </dl>
            </div>
          }</For>
          <Show when={data().changes.length}>
            <Button disabled={done() || store.busy("triage")} onClick={() => ctx.act({
              name: "apply-triage", data: { id: part.id, changes: data().changes },
            })}>{done() ? "Plan applied" : "Apply Triage Plan"}</Button>
          </Show>
        </div>
      );
    },
    "pelenloth.plan-sequence": part => {
      const data = () => part.data as { title: string; aiSummary: string; steps: AiPlanStep[] };
      return <Plan title={data().title} summary={data().aiSummary} steps={data().steps} />;
    },
    "pelenloth.analytics-card": part => {
      const data = () => part.data as TodoAnalytics;
      return (
        <div class="panel grid gap-3">
          <strong>{data().completed} done · {data().active} open · {data().overdueCount} overdue</strong>
          <ProgressBar label="Completion" showValue value={data().completionRate * 100} tone="success" />
        </div>
      );
    },
    "pelenloth.status": (part, ctx) => {
      const data = () => part.data as { state: string; mode: string };
      return <Show when={streaming(ctx.messageId)}><Badge variant="outline" role="status">{data().mode} · {data().state}</Badge></Show>;
    },
  };
}
