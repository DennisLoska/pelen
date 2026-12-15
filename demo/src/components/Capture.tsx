import { createSignal, For, onMount, Show } from "solid-js";
import {
  Button, Checkbox, Dialog, DialogContent, DialogTitle, IconArrowRight, IconSparkles, Textarea, toast,
} from "@pelen/kit/ui";
import type { MagicCaptureTask } from "../../shared/types.ts";
import { attempt, trpc, type Workspace } from "../lib/trpc.ts";
import { Changes, Priority, TaskMeta } from "./TaskDetails.tsx";

const examples = [
  { title: "Plan a launch", text: "Finalize the launch demo tomorrow P0 #launch, 45 min\nWrite release notes Friday #launch, 30 min" },
  { title: "Review designs", text: "Review mobile designs today P1 #design, 1 hour\nSend feedback to the team tomorrow, 15 min" },
  { title: "Organize my week", text: "Book a team check-in Monday, 15 min\nDraft the weekly report Friday, 45 min\nClean up my inbox, 20 min" },
];

export function Capture(props: { store: Workspace }) {
  const [text, setText] = createSignal("");
  const [preview, setPreview] = createSignal<MagicCaptureTask[]>([]);
  const [selected, setSelected] = createSignal<MagicCaptureTask[]>([]);
  const [busy, setBusy] = createSignal<"preview" | "instant" | "commit">();
  const edit = (value: string) => {
    setText(value);
    setPreview([]);
    setSelected([]);
  };

  async function extract(autoCreate: boolean) {
    setBusy(autoCreate ? "instant" : "preview");
    const response = await attempt(() => trpc.aiActions.magicCapture.mutate({ text: text(), autoCreate }));
    if (response) {
      const tasks = response.result.tasks;
      if (!tasks.length) {
        setPreview([]);
        toast({ title: "No tasks found", description: "Try a more specific description." });
      } else if (autoCreate) {
        edit("");
        toast({ title: "Tasks created · " + response.createdTodos.length, variant: "success" });
        await props.store.refreshTodos();
      } else {
        setPreview(tasks);
        setSelected(tasks);
      }
    }
    setBusy(undefined);
  }

  async function commit() {
    setBusy("commit");
    // Save the exact checked drafts. Retain failed rows so retries can't duplicate successful ones.
    const tasks = selected();
    const results = await Promise.allSettled(tasks.map(task => trpc.todos.create.mutate(task)));
    const failed = tasks.filter((_, index) => results[index].status === "rejected");
    const remaining = preview().filter(task => !tasks.includes(task) || failed.includes(task));
    setPreview(remaining);
    setSelected(failed);
    if (!remaining.length) setText("");
    toast({
      title: "Saved " + (tasks.length - failed.length) + " of " + tasks.length + " tasks",
      description: failed.length ? "The checked tasks could not be saved. Try again." : undefined,
      variant: failed.length ? "warning" : "success",
    });
    await props.store.refreshTodos();
    setBusy(undefined);
  }

  return (
    <section class="panel capture grid gap-3">
      <div class="page-heading">
        <h2 class="panel-heading justify-start gap-2"><IconSparkles class="text-primary" size={19} />AI Magic Capture</h2>
        <div class="controls">
          <For each={examples}>{example =>
            <button type="button" class="rounded-full border border-border bg-card/80 px-2.5 py-1 text-xs transition-colors hover:bg-accent hover:text-accent-foreground"
              disabled={!!busy()} onClick={() => edit(example.text)}>{example.title}</button>
          }</For>
        </div>
      </div>
      <div class="rounded-lg border border-input bg-background focus-within:ring-2 focus-within:ring-ring">
        <Textarea class="min-h-16 resize-y border-0 bg-transparent shadow-none focus-visible:ring-0" rows={2} aria-label="Capture tasks"
          placeholder="What’s on your mind? Try “Send the proposal tomorrow, then review the budget Friday.”"
          value={text()} disabled={!!busy()} onInput={e => edit(e.currentTarget.value)} />
        <div class="controls justify-end px-3 pb-3">
          <Button size="sm" variant="outline" loading={busy() === "preview"} disabled={!!busy() || !text().trim()} onClick={() => extract(false)}>AI Extract Preview</Button>
          <Button size="sm" loading={busy() === "instant"} disabled={!!busy() || !text().trim() || !!preview().length} onClick={() => extract(true)}>Instant Capture<IconArrowRight size={14} /></Button>
        </div>
      </div>
      <Show when={preview().length}>
        <For each={preview()}>{task =>
          <div class="grid gap-1 border-b border-border pb-3">
            <div class="controls justify-between">
              <Checkbox checked={selected().includes(task)} disabled={!!busy()} label={task.title}
                onChange={checked => setSelected(items => checked ? [...items, task] : items.filter(item => item !== task))} />
              <Priority value={task.priority} />
            </div>
            <TaskMeta task={task} />
          </div>
        }</For>
        <div class="controls justify-end">
          <Button variant="ghost" disabled={!!busy()} onClick={() => edit(text())}>Dismiss</Button>
          <Button loading={busy() === "commit"} disabled={!!busy() || !selected().length} onClick={commit}>
            {selected().length === preview().length ? "Commit All to SQLite" : "Commit Selected to SQLite"}
          </Button>
        </div>
      </Show>
    </section>
  );
}

type Proposal = Awaited<ReturnType<typeof trpc.aiActions.proposeTriage.mutate>>;

export function TriageDialog(props: { store: Workspace; close: () => void }) {
  const [plan, setPlan] = createSignal<Proposal>();
  const [loading, setLoading] = createSignal(true);
  async function propose() {
    setLoading(true);
    setPlan(await attempt(() => trpc.aiActions.proposeTriage.mutate()));
    setLoading(false);
  }
  onMount(() => void propose());
  return (
    <Dialog open onOpenChange={open => { if (!open) props.close(); }}>
      <DialogContent class="max-w-2xl">
        <DialogTitle>AI Triage Backlog</DialogTitle>
        <div class="mt-4 grid gap-4 text-sm">
          <Show when={!loading()} fallback={<p role="status">Reviewing open tasks…</p>}>
            <Show when={plan()} fallback={<Button onClick={propose}>Retry</Button>}>{proposal => <>
              <p>{proposal().summary}</p>
              <For each={proposal().changes} fallback={<p>No changes proposed.</p>}>{change => {
                const task = () => props.store.find(change.todoId);
                const before = () => Object.fromEntries(Object.entries(task() ?? {}).filter(([key]) => key in change.patch));
                return (
                  <div class="grid min-w-0 gap-2">
                    <strong>{task()?.title ?? "Task unavailable"}</strong>
                    <p class="text-muted-foreground">{change.reason}</p>
                    <Changes before={before()} after={{ ...before(), ...change.patch }} />
                  </div>
                );
              }}</For>
              <Button loading={props.store.busy("triage")} disabled={!proposal().changes.length} onClick={async () => {
                if (await props.store.applyTriage(proposal().changes)) props.close();
              }}>Apply Triage</Button>
            </>}</Show>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  );
}
