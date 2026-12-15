import { batch, createSignal, onMount } from "solid-js";
import { createPelenClient } from "@pelen/kit/rpc";
import { toast } from "@pelen/kit/ui";
import type { AppRouter } from "../../server/trpc.ts";
import type {
  AiTriageChange, Project, ProjectCreateInput, Todo, TodoActivity, TodoAnalytics, TodoCreateInput, TodoUpdateInput,
} from "../../shared/types.ts";

export const trpc = createPelenClient<AppRouter>({ url: "/api/trpc" });
type Meta = Awaited<ReturnType<typeof trpc.workspace.meta.query>>;

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export async function attempt<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    toast({ title: "Request failed", description: errorMessage(error), variant: "destructive" });
    return undefined;
  }
}

export function createWorkspaceStore() {
  const [todos, setTodos] = createSignal<Todo[]>([]);
  const [projects, setProjects] = createSignal<Project[]>([]);
  const [analytics, setAnalytics] = createSignal<TodoAnalytics>();
  const [activity, setActivity] = createSignal<TodoActivity[]>([]);
  const [meta, setMeta] = createSignal<Meta>();
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string>();
  const [metaError, setMetaError] = createSignal<string>();
  const [pending, setPending] = createSignal(new Set<string>());
  let revision = 0;
  let metaRevision = 0;

  async function refreshTodos() {
    const request = ++revision;
    setLoading(true);
    try {
      const [items, groups, stats, events] = await Promise.all([
        trpc.todos.list.query(), trpc.projects.list.query(), trpc.todos.analytics.query(),
        trpc.todos.activity.query({ limit: 50 }),
      ]);
      if (request !== revision) return;
      batch(() => {
        setTodos(items);
        setProjects(groups);
        setAnalytics(stats);
        setActivity(events);
        setError(undefined);
      });
    } catch (err) {
      if (request === revision) setError(errorMessage(err));
    } finally {
      if (request === revision) setLoading(false);
    }
  }

  async function refreshMeta() {
    const request = ++metaRevision;
    try {
      const result = await trpc.workspace.meta.query();
      if (request !== metaRevision) return;
      setMeta(result);
      setMetaError(undefined);
    } catch (err) {
      if (request === metaRevision) setMetaError(errorMessage(err));
    }
  }

  const refreshAll = () => Promise.all([refreshTodos(), refreshMeta()]);
  onMount(() => void refreshAll());

  const busy = (key: string) => pending().has(key);
  async function mutate<T>(key: string, operation: () => Promise<T>, title: string) {
    if (busy(key)) return;
    setPending(previous => new Set(previous).add(key));
    try {
      const result = await attempt(operation);
      if (result !== undefined) {
        toast({ title, variant: "success" });
        await refreshTodos();
      }
      return result;
    } finally {
      setPending(previous => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
    }
  }

  return {
    todos, projects, analytics, activity, meta, loading, busy, refreshAll, refreshTodos, refreshMeta,
    error: () => error() ?? metaError(),
    find: (id: string) => todos().find(todo => todo.id === id),
    project: (id: string | null) => projects().find(project => project.id === id),
    create: (input: TodoCreateInput) => mutate("create", () => trpc.todos.create.mutate(input), "Task created"),
    createProject: (input: ProjectCreateInput) =>
      mutate("project", () => trpc.projects.create.mutate(input), "Project created"),
    update: (id: string, patch: TodoUpdateInput) =>
      mutate(id, () => trpc.todos.update.mutate({ id, patch }), "Task updated"),
    complete: (id: string) => mutate(id, () => trpc.todos.complete.mutate({ id }), "Task completed"),
    remove: (id: string) => mutate(id, () => trpc.todos.delete.mutate({ id }), "Task removed"),
    breakdown: (todoId: string) =>
      mutate(todoId, () => trpc.aiActions.breakdownTodo.mutate({ todoId }), "Execution plan saved"),
    applyTriage: (changes: AiTriageChange[]) =>
      mutate("triage", () => trpc.todos.bulkApplyTriage.mutate({ changes }), "Triage applied"),
  };
}

export type Workspace = ReturnType<typeof createWorkspaceStore>;
