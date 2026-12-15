import { toolMediaResult } from "@pelen/kit/ai";
import { parseCustomPart } from "@pelen/kit/chat";
import { toolCustomResult } from "@pelen/kit/chat/server";
import { zodChatTool } from "@pelen/kit/rpc/server";
import { z } from "zod";
import {
  MagicCaptureTaskSchema,
  TodoFilterInputSchema,
  TodoUpdateInputSchema,
  type Todo,
} from "../../shared/types.ts";
import type { TodoRepo } from "../db/todo-repo.ts";
import { generateTaskBreakdown, proposeBacklogTriage, type ActionDeps } from "./actions.ts";
import { rankTasks } from "./local-planner.ts";

const selector = z.object({ id: z.string().trim().min(1).optional(), title: z.string().trim().min(1).optional() });
const newTask = MagicCaptureTaskSchema.partial().required({ title: true }).extend({
  status: TodoUpdateInputSchema.shape.status,
});

function findTodo(repo: TodoRepo, { id, title }: z.infer<typeof selector>) {
  if (id) return repo.getTodo(id);
  if (!title) return null;
  const needle = title.toLowerCase();
  const open = repo.listTodos({ status: ["inbox", "todo", "in_progress", "review"] });
  const matches = open.filter((todo) => todo.title.toLowerCase().includes(needle));
  const exact = matches.filter((todo) => todo.title.toLowerCase() === needle);
  if (exact.length === 1) return exact[0];
  if (matches.length) return matches.length === 1 ? matches[0] : null;
  const words = needle.split(/\s+/);
  if (words.length < 2) return null;
  const candidates = open.filter((todo) => {
    const tokens = todo.title.toLowerCase().split(/\s+/);
    return words.every((word) => tokens.includes(word));
  });
  return candidates.length === 1 ? candidates[0] : null;
}

function display(kind: string, data: unknown) {
  const part = parseCustomPart({ type: "custom", kind: "pelenloth." + kind, id: crypto.randomUUID(), data });
  return part ? [part] : [];
}

function compact({ id, title, status, priority, dueDate }: Todo) {
  return { id, title, status, priority, dueDate };
}

const clarify = { summary: "I couldn’t identify one task. Please give the exact title or ID." };

export function createPelenlothTools(deps: ActionDeps) {
  const { todoRepo } = deps;
  return [
    zodChatTool({
      name: "list_todos",
      description: "Find tasks by filters. Set focus to rank by deadline and priority.",
      input: TodoFilterInputSchema.extend({ focus: z.boolean().optional() }),
      activityLabel: "Finding tasks",
      execute({ limit, focus, ...filter }) {
        const matches = todoRepo.listTodos(filter);
        if (focus) rankTasks(matches);
        const todos = matches.slice(0, Math.min(limit ?? (focus ? 3 : 12), 30));
        const title = filter.overdue ? "Overdue tasks" : focus ? "Top priorities" : "Workspace tasks";
        const data = { title, total: matches.length, todos };
        return toolCustomResult(
          { ...data, todos: todos.map(compact) },
          display("todo-list", data),
          "Found " + matches.length + (matches.length === 1 ? " task" : " tasks"),
        );
      },
    }),
    zodChatTool({
      name: "create_todo",
      description: "Create one task when explicitly requested.",
      input: newTask,
      activityLabel: "Creating task",
      execute(input) {
        const todo = todoRepo.createTodo(input, "ai");
        const summary =
          "Created **" +
          todo.title +
          "** · " +
          todo.priority.toUpperCase() +
          (todo.dueDate ? " · due " + todo.dueDate : "");
        return toolCustomResult(
          { todo: compact(todo), summary },
          display("todo-card", { todo, action: "created" }),
          summary,
        );
      },
    }),
    zodChatTool({
      name: "update_todo",
      description: "Change only requested fields on one task by ID or unique title.",
      input: selector.extend({ patch: TodoUpdateInputSchema }),
      activityLabel: "Updating task",
      execute({ patch, ...target }) {
        const before = findTodo(todoRepo, target);
        if (!before || !Object.keys(patch).length) return clarify;
        const after = todoRepo.updateTodo(before.id, patch, "ai");
        const summary = "Updated **" + after.title + "** · " + Object.keys(patch).join(", ");
        return toolCustomResult(
          { todo: compact(after), summary },
          display("todo-diff", { todoId: before.id, title: after.title, before, after }),
          summary,
        );
      },
    }),
    zodChatTool({
      name: "complete_todo",
      description: "Mark one task done by ID or unique title.",
      input: selector,
      activityLabel: "Completing task",
      execute(input) {
        const match = findTodo(todoRepo, input);
        if (!match) return clarify;
        const todo = todoRepo.updateTodo(match.id, { status: "done" }, "ai");
        const summary = "Completed **" + todo.title + "**.";
        return toolCustomResult(
          { todo: compact(todo), summary },
          display("todo-card", { todo, action: "completed" }),
          summary,
        );
      },
    }),
    zodChatTool({
      name: "triage_backlog",
      description: "Propose backlog improvements for review. Makes no changes.",
      input: z.object({}),
      activityLabel: "Reviewing backlog",
      async execute() {
        const plan = await proposeBacklogTriage(deps);
        return toolCustomResult(plan, display("triage-plan", { ...plan, applied: false }), plan.summary);
      },
    }),
    zodChatTool({
      name: "breakdown_todo",
      description: "Generate and save execution steps for a task by ID or unique title.",
      input: selector,
      activityLabel: "Planning next steps",
      async execute(input) {
        const todo = findTodo(todoRepo, input);
        if (!todo) return clarify;
        const { summary, steps } = await generateTaskBreakdown(deps, todo.id);
        const latest = todoRepo.getTodo(todo.id);
        if (!latest || latest.updatedAt !== todo.updatedAt) {
          return { summary: "The task changed. Please request a fresh plan." };
        }
        todoRepo.updateTodo(todo.id, { aiPlan: steps, aiSummary: summary }, "ai");
        const data = { todoId: todo.id, title: todo.title, aiSummary: summary, steps };
        return toolCustomResult({ summary, steps }, display("plan-sequence", data), summary);
      },
    }),
    zodChatTool({
      name: "workspace_analytics",
      description: "Show completion, velocity, active work and overdue counts.",
      input: z.object({}),
      activityLabel: "Calculating task velocity",
      execute() {
        const analytics = todoRepo.getAnalytics();
        const { total, completed, active, overdueCount, dailyVelocity } = analytics;
        const summary =
          "**" + completed + " of " + total + "** tasks completed · " + active + " active · " + overdueCount + " overdue.";
        const result = toolMediaResult({ summary, dailyVelocity, completed, total, active, overdueCount }, [
          { kind: "image", url: "/api/artifacts/velocity.png", alt: "Workspace Task Velocity Chart" },
        ]);
        return toolCustomResult(result, display("analytics-card", analytics), summary);
      },
    }),
  ];
}
