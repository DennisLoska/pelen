import { createResource, createSignal, For, Show } from "solid-js";
import {
  Button, Dialog, DialogContent, DialogTitle, IconMessage, IconSparkles, IconTrash, Input, Select,
  Sheet, SheetContent, SheetTitle, Textarea,
} from "@pelen/kit/ui";
import type { EnergyLevel, Todo, TodoCreateInput, TodoPriority, TodoStatus } from "../../shared/types.ts";
import { attempt, trpc, type Workspace } from "../lib/trpc.ts";
import { ActivityLog, Plan, priorities, statusLabels } from "./TaskDetails.tsx";

interface EditorProps {
  store: Workspace;
  task?: Todo;
  close: () => void;
}

export function TaskEditor(props: EditorProps) {
  // Keep the draft independent of refreshes while AI updates the task's plan.
  const initial = props.task;
  const [status, setStatus] = createSignal<TodoStatus>(initial?.status ?? "inbox");
  const [priority, setPriority] = createSignal<TodoPriority>(initial?.priority ?? "p2");
  const [project, setProject] = createSignal(initial?.projectId ?? "none");
  const [energy, setEnergy] = createSignal<EnergyLevel>(initial?.energyLevel ?? "medium");
  const [confirm, setConfirm] = createSignal(false);
  const busy = () => props.store.busy(initial?.id ?? "create");

  async function save(form: HTMLFormElement) {
    const fields = new FormData(form);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const draft: TodoCreateInput = {
      title: value("title"), description: value("description"), status: status(), priority: priority(),
      projectId: project() === "none" ? null : project(), energyLevel: energy(),
      dueDate: value("due") || null, estimateMinutes: Number(value("estimate")) || null,
      tags: [...new Set(value("tags").split(",").map(tag => tag.trim()).filter(Boolean))],
    };
    if (!draft.title) return;
    if (!initial) {
      if (await props.store.create(draft)) props.close();
      return;
    }
    const patch = Object.fromEntries(Object.entries(draft).filter(([key, next]) =>
      JSON.stringify(initial[key as keyof Todo]) !== JSON.stringify(next)));
    if (!Object.keys(patch).length || await props.store.update(initial.id, patch)) props.close();
  }

  return (
    <form class="grid gap-4" onSubmit={event => { event.preventDefault(); void save(event.currentTarget); }}>
      <label class="field">Title<Input name="title" value={initial?.title ?? ""} placeholder="What needs doing?" required pattern=".*\S.*" /></label>
      <label class="field">Description<Textarea name="description" rows={3} value={initial?.description ?? ""} placeholder="Add context, links or notes…" /></label>
      <div class="grid grid-cols-2 gap-3">
        <Select label="Status" value={status()} onChange={value => setStatus(value as TodoStatus)}
          options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))} />
        <Select label="Priority" value={priority()} onChange={value => setPriority(value as TodoPriority)}
          options={priorities.map(value => ({ value, label: value.toUpperCase() }))} />
        <Select label="Project" value={project()} onChange={setProject} class="min-w-0"
          options={[{ value: "none", label: "Unassigned" }, ...props.store.projects().map(p => ({ value: p.id, label: p.name }))]} />
        <Select label="Energy" value={energy()} onChange={value => setEnergy(value as EnergyLevel)}
          options={["low", "medium", "high"].map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }))} />
        <label class="field">Due date<Input class="min-w-0" type="date" name="due" value={initial?.dueDate ?? ""} /></label>
        <label class="field">Estimate (min)<Input type="number" min={1} step={1} name="estimate" value={initial?.estimateMinutes ?? ""} /></label>
      </div>
      <label class="field">Tags<Input name="tags" placeholder="design, launch" value={initial?.tags.join(", ") ?? ""} /></label>
      <div class="controls justify-end">
        <Show when={initial}>{task => (
          <Button class="mr-auto" variant={confirm() ? "destructive" : "ghost"} disabled={busy()} onClick={async () => {
            if (!confirm()) return setConfirm(true);
            if (await props.store.remove(task().id)) props.close();
          }}><IconTrash />{confirm() ? "Confirm delete" : "Delete"}</Button>
        )}</Show>
        <Button variant="outline" onClick={props.close}>Cancel</Button>
        <Button type="submit" disabled={busy()}>{initial ? "Save" : "Create task"}</Button>
      </div>
    </form>
  );
}

export function ProjectDialog(props: { store: Workspace; close: () => void }) {
  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [color, setColor] = createSignal(0);
  return (
    <Dialog open onOpenChange={open => { if (!open) props.close(); }}>
      <DialogContent>
        <DialogTitle>New project</DialogTitle>
        <form class="mt-5 grid gap-4" onSubmit={async event => {
          event.preventDefault();
          if (await props.store.createProject({ name: name().trim(), description: description(), colorToken: "--chart-" + color() })) props.close();
        }}>
          <label class="field">Project name<Input required value={name()} onInput={e => setName(e.currentTarget.value)} /></label>
          <label class="field">Description<Textarea value={description()} onInput={e => setDescription(e.currentTarget.value)} /></label>
          <fieldset>
            <legend class="mb-2 text-sm font-medium">Project color</legend>
            <div class="controls">
              <For each={[0,1,2,3,4,5,6,7]}>{i =>
                <button type="button" class="size-6 rounded-full border border-border aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-popover"
                  style={{ background: "var(--chart-" + i + ")" }} aria-label={"Color " + (i + 1)}
                  aria-pressed={i === color()} onClick={() => setColor(i)} />
              }</For>
            </div>
          </fieldset>
          <Button type="submit" disabled={!name().trim()} loading={props.store.busy("project")}>Create project</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TaskInspector(props: EditorProps & { task: Todo; ask: (task: Todo) => void }) {
  const [events] = createResource(() => props.task.updatedAt, () => {
    const todoId = props.task.id;
    return attempt(() => trpc.todos.activity.query({ todoId, limit: 100 }));
  });
  return (
    <Sheet open onOpenChange={open => { if (!open) props.close(); }}>
      <SheetContent class="w-[33rem] max-w-full p-0">
        <div class="grid gap-5 p-5">
          <SheetTitle class="pr-10">Task inspector</SheetTitle>
          <TaskEditor store={props.store} task={props.task} close={props.close} />
          <div class="controls border-t border-border pt-5">
            <Button loading={props.store.busy(props.task.id)} onClick={() => props.store.breakdown(props.task.id)}><IconSparkles />AI Break Down</Button>
            <Button variant="outline" onClick={() => props.ask(props.task)}><IconMessage />Ask AI Copilot</Button>
          </div>
          <Plan steps={props.task.aiPlan} title="Execution plan" summary={props.task.aiSummary} />
          <section class="min-w-0">
            <h3 class="panel-heading">Task activity</h3>
            <Show when={!events.loading} fallback={<p class="text-sm">Loading activity…</p>}>
              <ActivityLog events={events() ?? []} />
            </Show>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
