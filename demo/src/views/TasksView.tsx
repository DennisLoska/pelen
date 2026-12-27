import { createMemo, createSignal, For, Show } from "solid-js";
import {
  Badge, Button, Checkbox, DataTable, Dialog, DialogContent, DialogTitle, IconArrowLeft, IconArrowRight,
  IconCheck, IconPlus, IconSearch, IconSparkles, Input, MetricCard, ProgressBar, Select,
  Tabs, TabsContent, TabsList, TabsTrigger, type DataTableColumn,
} from "@pelen/kit/ui";
import type { Todo, TodoPriority } from "../../shared/types.ts";
import { Capture, TriageDialog } from "../components/Capture.tsx";
import { Plan, priorities, Priority, statusLabels, TaskMeta } from "../components/TaskDetails.tsx";
import { ProjectDialog, TaskEditor, TaskInspector } from "../components/TaskEditor.tsx";
import type { Workspace } from "../lib/trpc.ts";

const lanes = ["inbox", "todo", "in_progress", "review", "done"] as const;
const tones = ["muted", "info", "primary", "warning", "success"] as const;
const open = (todo: Todo) => todo.status !== "done" && todo.status !== "archived";
const urgent = (todo: Todo) => todo.priority === "p0" || todo.priority === "p1";

interface TaskProps {
  store: Workspace;
  inspect: (id: string) => void;
}

function Metrics(props: { store: Workspace }) {
  const active = createMemo(() => props.store.todos().filter(open));
  return (
    <Show when={props.store.analytics()}>{stats =>
      <section class="grid gap-3" aria-label="Workspace metrics">
        <div class="grid grid-cols-2 gap-3 @[48rem]:grid-cols-4">
          <MetricCard label="Open Tasks" value={stats().active} subtitle={stats().overdueCount + " overdue"} />
          <MetricCard label="Completion Rate" value={Math.round(stats().completionRate * 100) + "%"}
            subtitle={stats().completed + " done"} trend={stats().dailyVelocity.map(day => day.completed)} />
          <MetricCard label="Urgent P0/P1" value={active().filter(urgent).length} subtitle="Open priorities" />
          <MetricCard label="Estimated Hours" value={(active().reduce((sum, t) => sum + (t.estimateMinutes ?? 0), 0) / 60).toFixed(1)} subtitle="Remaining effort" />
        </div>
        <ProgressBar size="sm" ariaLabel="Status distribution" segments={lanes.map((status, i) => ({
          label: statusLabels[status], value: stats().byStatus[status], tone: tones[i],
        }))} />
      </section>
    }</Show>
  );
}

function Tile(props: TaskProps & { task: Todo; index: number }) {
  const project = () => props.store.project(props.task.projectId);
  const move = (offset: number) => props.store.update(props.task.id, { status: lanes[props.index + offset] });
  return (
    <article class="task-tile">
      <div class="flex flex-wrap items-center justify-between gap-1.5">
        <Priority value={props.task.priority} />
        <Show when={props.task.aiPlan.length}><Badge variant="outline" class="ml-auto gap-1"><IconSparkles size={12} />Plan</Badge></Show>
        <Checkbox class="quick-action" checked={props.task.status === "done"} disabled={props.store.busy(props.task.id)}
          label={<span class="sr-only">Complete {props.task.title}</span>}
          onChange={done => done ? props.store.complete(props.task.id) : props.store.update(props.task.id, { status: "todo" })} />
      </div>
      <button class="task-title text-left text-sm leading-snug font-semibold [overflow-wrap:anywhere]"
        classList={{ "line-through": props.task.status === "done" }} onClick={() => props.inspect(props.task.id)}>{props.task.title}</button>
      <Show when={project()}>{p =>
        <span class="inline-flex max-w-full items-center gap-1.5 justify-self-start rounded-full bg-muted px-2 py-1 text-xs">
          <span class="size-2 shrink-0 rounded-full" style={{ background: "var(" + p().colorToken + ")" }} />
          <span class="truncate">{p().name}</span>
        </span>
      }</Show>
      <TaskMeta task={props.task} />
      <div class="flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2">
        <Button class="quick-action h-7 gap-1 px-1 text-xs whitespace-nowrap" variant="ghost" size="sm" loading={props.store.busy(props.task.id)}
          onClick={async () => { if (await props.store.breakdown(props.task.id)) props.inspect(props.task.id); }}><IconSparkles size={13} />Break down</Button>
        <div class="quick-action flex shrink-0">
          <For each={[-1, 1]}>{offset => {
            const destination = () => lanes[props.index + offset];
            return <Show when={destination()}>{dest => {
              const label = () => "Move to " + statusLabels[dest()];
              return <Button variant="ghost" class="size-7 p-0" title={label()} aria-label={label()} disabled={props.store.busy(props.task.id)}
                onClick={() => move(offset)}>{offset < 0 ? <IconArrowLeft size={14} /> : <IconArrowRight size={14} />}</Button>;
            }}</Show>;
          }}</For>
        </div>
      </div>
    </article>
  );
}

function TaskTable(props: TaskProps & { rows: Todo[] }) {
  const columns: DataTableColumn<Todo>[] = [
    { key: "title", header: "Title", sortable: true, cell: row =>
      <button class="text-left font-medium hover:underline" onClick={() => props.inspect(row.id)}>{row.title}</button> },
    { key: "status", header: "Status", sortable: true, accessor: row => statusLabels[row.status] },
    { key: "priority", header: "Priority", sortable: true, cell: row => <Priority value={row.priority} /> },
    { key: "project", header: "Project", sortable: true, accessor: row => props.store.project(row.projectId)?.name ?? "Unassigned" },
    { key: "estimateMinutes", header: "Estimate", sortable: true, cell: row => row.estimateMinutes ? row.estimateMinutes + "m" : "—" },
    { key: "dueDate", header: "Due date", sortable: true, cell: row => row.dueDate ?? "—" },
    { key: "actions", header: "Actions", align: "right", cell: row => <div class="controls justify-end">
      <Button size="sm" variant="outline" onClick={() => props.inspect(row.id)}>Edit</Button>
      <Show when={open(row)}><Button size="sm" variant="ghost" aria-label={"Complete " + row.title}
        disabled={props.store.busy(row.id)} onClick={() => props.store.complete(row.id)}><IconCheck /></Button></Show>
    </div> },
  ];
  return <DataTable rows={props.rows} columns={columns} getRowId={row => row.id} onRowClick={row => props.inspect(row.id)}
    responsive="stack" emptyState="No matching tasks" />;
}

function Focus(props: TaskProps & { rows: Todo[] }) {
  const focus = createMemo(() => props.rows.filter(row => open(row) && (urgent(row) || row.status === "in_progress" || row.status === "todo"))
    .sort((a, b) => a.priority.localeCompare(b.priority) || Number(b.status === "in_progress") - Number(a.status === "in_progress")
      || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999")).slice(0, 5));
  return (
    <div class="grid gap-3">
      <For each={focus()} fallback={<p class="panel text-sm">No matching tasks in focus. Move a task to To do or raise its priority.</p>}>{task =>
        <article class="panel grid gap-3">
          <div class="page-heading">
            <div class="controls">
              <Priority value={task.priority} />
              <button class="text-left font-semibold hover:underline" onClick={() => props.inspect(task.id)}>{task.title}</button>
            </div>
            <div class="controls">
              <Button size="sm" variant="outline" loading={props.store.busy(task.id)} onClick={() => props.store.breakdown(task.id)}>
                <IconSparkles />Generate AI Breakdown
              </Button>
              <Button size="sm" disabled={props.store.busy(task.id)} onClick={() => props.store.complete(task.id)}>Mark Done</Button>
            </div>
          </div>
          <TaskMeta task={task} />
          <Plan steps={task.aiPlan} summary={task.aiSummary} title="Execution plan" />
        </article>
      }</For>
    </div>
  );
}

export function TasksView(props: TaskProps & { selected?: string; close: () => void; ask: (task: Todo) => void }) {
  const store = props.store;
  const [dialog, setDialog] = createSignal<"task" | "project" | "triage">();
  const close = () => setDialog(undefined);
  const [search, setSearch] = createSignal("");
  const [project, setProject] = createSignal("all");
  const [priority, setPriority] = createSignal<TodoPriority>();
  const filtered = createMemo(() => {
    const query = search().trim().toLowerCase();
    return store.todos().filter(row =>
      (project() === "all" || (row.projectId ?? "none") === project()) &&
      (!priority() || row.priority === priority()) &&
      (!query || [row.title, row.description, ...row.tags].some(field => field.toLowerCase().includes(query))));
  });

  return (
    <div class="workspace">
      <header class="page-heading">
        <h1>Tasks</h1>
        <div class="controls">
          <Button variant="outline" onClick={() => setDialog("triage")}><IconSparkles />AI Triage Backlog</Button>
          <Button variant="outline" onClick={() => setDialog("project")}><IconPlus />New Project</Button>
          <Button onClick={() => setDialog("task")}><IconPlus />New Task</Button>
        </div>
      </header>
      <Capture store={store} />
      <Metrics store={store} />
      <Tabs defaultValue="board" class="min-w-0">
        <div class="page-heading">
          <div class="controls">
            <div class="relative">
              <IconSearch class="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="Search tasks" class="w-48 pl-9" placeholder="Search tasks…" value={search()} onInput={e => setSearch(e.currentTarget.value)} />
            </div>
            <Select class="w-44" ariaLabel="Filter by project" value={project()} onChange={setProject}
              options={[{ value: "all", label: "All projects" }, { value: "none", label: "Unassigned" },
                ...store.projects().map(p => ({ value: p.id, label: p.name }))]} />
            <div class="controls gap-1" role="group" aria-label="Filter by priority">
              <For each={priorities}>{p =>
                <button class="rounded-full border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                  aria-pressed={p === priority()} onClick={() => setPriority(priority() === p ? undefined : p)}>{p.toUpperCase()}</button>
              }</For>
            </div>
          </div>
          <TabsList>
            <TabsTrigger value="board">Board</TabsTrigger>
            <TabsTrigger value="table">Table</TabsTrigger>
            <TabsTrigger value="focus">Focus</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="board">
          <div class="board">
            <For each={lanes}>{(status, index) => {
              const tasks = createMemo(() => filtered().filter(task => task.status === status));
              return (
                <section class="min-w-0 snap-start rounded-xl bg-muted/50 p-2">
                  <h2 class="flex items-center gap-2 px-1 pt-1 pb-3 text-sm font-semibold">
                    <span class="size-2 rounded-full" style={{ background: "var(--chart-" + index() + ")" }} />
                    {statusLabels[status]}<span class="ml-auto text-xs text-muted-foreground tabular-nums">{tasks().length}</span>
                  </h2>
                  <div class="grid gap-2">
                    <For each={tasks()} fallback={<p class="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">{store.loading() ? "Loading…" : "No tasks"}</p>}>
                      {task => <Tile store={store} task={task} index={index()} inspect={props.inspect} />}
                    </For>
                  </div>
                </section>
              );
            }}</For>
          </div>
        </TabsContent>
        <TabsContent value="table"><TaskTable rows={filtered()} store={store} inspect={props.inspect} /></TabsContent>
        <TabsContent value="focus"><Focus rows={filtered()} store={store} inspect={props.inspect} /></TabsContent>
      </Tabs>
      <Show when={dialog() === "task"}>
        <Dialog open onOpenChange={open => { if (!open) close(); }}>
          <DialogContent><DialogTitle class="mb-5">New task</DialogTitle><TaskEditor store={store} close={close} /></DialogContent>
        </Dialog>
      </Show>
      <Show when={dialog() === "project"}><ProjectDialog store={store} close={close} /></Show>
      <Show when={dialog() === "triage"}><TriageDialog store={store} close={close} /></Show>
      <Show when={props.selected} keyed>{id =>
        <Show when={store.find(id)}>{task => <TaskInspector task={task()} store={store} close={props.close} ask={props.ask} />}</Show>
      }</Show>
    </div>
  );
}
