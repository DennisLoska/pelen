import { z } from "zod";
import type {
  AiBreakdownResponse,
  AiDailyBriefingResponse,
  AiTriageChange,
  MagicCaptureTask,
  Project,
  Todo,
  TodoPriority,
} from "../../shared/types.ts";
import { localDate } from "../db/todo-repo.ts";

type Task = Pick<
  Todo,
  "id" | "title" | "description" | "priority" | "dueDate" | "status" | "estimateMinutes" | "energyLevel"
>;
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const datePattern =
  /\b(?:(?:due|by|on)\s+)?(today|tonight|tomorrow|next week|in \d{1,3} days?|(?:next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{4}-\d\d-\d\d)\b/i;
const durationPattern = /\b(\d{1,4}(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/i;
const priorityPattern = /\b(p[0-3]|urgent|asap|critical|high priority|important|low priority|someday)\b/i;
const tagPattern = /#([\p{L}\d_-]+)/gu;

function deadline(value: string) {
  const match = datePattern.exec(value)?.[1].toLowerCase();
  if (!match) return null;
  if (match.includes("-")) return z.iso.date().safeParse(match).data ?? null;
  const weekday = weekdays.indexOf(match.replace("next ", ""));
  const now = new Date();
  const offset =
    weekday !== -1
      ? (weekday - now.getDay() + 7) % 7 || 7
      : match === "tomorrow"
        ? 1
        : match === "next week"
          ? 7
          : Number(match.match(/\d+/)?.[0] ?? 0);
  return localDate(now.getTime(), offset);
}

export function taskFields(text: string) {
  const time = durationPattern.exec(text);
  const estimateMinutes = time && Math.round(Number(time[1]) * (/^h/i.test(time[2]) ? 60 : 1));
  const dueDate = deadline(text);
  const level = text.match(/\bp[0-3]\b/i)?.[0] ?? priorityPattern.exec(text)?.[1];
  const priority: TodoPriority | undefined = !level
    ? undefined
    : /urgent|asap|critical|p0/i.test(level)
      ? "p0"
      : /high|important|p1/i.test(level)
        ? "p1"
        : /low|someday|p3/i.test(level)
          ? "p3"
          : "p2";
  const tags = [...new Set(Array.from(text.matchAll(tagPattern), (match) => match[1].toLowerCase()))];
  return { priority, estimateMinutes: estimateMinutes || null, dueDate, tags };
}

export function taskTitle(value: string) {
  return value
    .replace(tagPattern, "")
    .replace(datePattern, "")
    .replace(durationPattern, "")
    .replace(priorityPattern, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\b(?:low|medium|high)[ -]energy\b/i, "")
    .replace(/[\s,]*(?:for|in|by|due)\s*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s:,"'!*-]+|[\s:,"'!.?-]+$/g, "");
}

export function capture(text: string, projects: Pick<Project, "name" | "id">[] = []): MagicCaptureTask[] {
  const notes = text.replace(/^[ \t]*(?:[-*]|\d+[.)])\s+(?:\[[ x]\]\s*)?/gim, "");
  const separator =
    /\r?\n|;|•|[.!?]\s+|(?:,\s+|\s+and\s+)(?:then\s+)?(?=(?:buy|call|book|write|send|email|plan|review|fix|prepare|schedule)\b)/i;
  return notes
    .split(separator)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const fields = taskFields(line);
      const project = projects.find((item) => line.toLowerCase().includes(item.name.toLowerCase()));
      const body = line.replace(/^(?:(?:p[0-3]|urgent|important)\s+)?(?:task|todo|reminder)\s*:\s*/i, "");
      const title = taskTitle(body.split(/\s+[-–—]\s+|:\s+/)[0]) || taskTitle(body) || line;
      const quick = /^(call|email|book|send|buy|schedule|reply)\b/i.test(title);
      const deep = /\b(build|develop|write|design|research|implement|analyze|debug)\b/i.test(title);
      const estimateMinutes = fields.estimateMinutes ?? (quick ? 15 : deep ? 60 : 30);
      const energy = /\b(low|medium|high)[ -]energy\b/i.exec(line)?.[1].toLowerCase();
      const tag = quick ? "admin" : deep ? "focus" : /review|check/i.test(title) ? "review" : "planning";
      return {
        title,
        description: line,
        tags: fields.tags.length ? fields.tags : [tag],
        priority: fields.priority ?? (fields.dueDate && fields.dueDate <= localDate(Date.now()) ? "p1" : "p2"),
        dueDate: fields.dueDate,
        estimateMinutes,
        projectId: project?.id ?? null,
        energyLevel:
          energy === "low" || energy === "medium" || energy === "high"
            ? energy
            : estimateMinutes <= 15
              ? "low"
              : estimateMinutes >= 60
                ? "high"
                : "medium",
      };
    });
}

export function triage(todos: Task[]) {
  const changes: AiTriageChange[] = [];
  const now = Date.now();
  for (const todo of todos) {
    const patch: AiTriageChange["patch"] = {};
    const reasons: string[] = [];
    if (todo.status === "inbox") {
      patch.status = "todo";
      reasons.push("Move this capture into the active queue");
    }
    if (todo.dueDate && todo.dueDate <= localDate(now) && todo.priority > "p1") {
      patch.priority = "p1";
      reasons.push("Give this deadline attention today");
    }
    if (!todo.dueDate && (todo.priority <= "p1" || todo.status === "inbox")) {
      const offset = { p0: 0, p1: 1, p2: 3, p3: 7 }[todo.priority];
      patch.dueDate = localDate(now, offset);
      reasons.push("Set a target date based on its " + todo.priority.toUpperCase() + " priority");
    }
    if (!todo.estimateMinutes) {
      patch.estimateMinutes = { low: 15, medium: 30, high: 60 }[todo.energyLevel];
      reasons.push("Reserve " + patch.estimateMinutes + " minutes for " + todo.energyLevel + "-energy work");
    }
    if (reasons.length) changes.push({ todoId: todo.id, patch, reason: reasons.join(". ") + "." });
  }
  return {
    changes,
    summary: changes.length
      ? "Suggested changes for " + changes.length + " of " + todos.length + " open tasks. Review before applying."
      : "No scheduling gaps found in the open backlog.",
  };
}

export function breakdown(todo: Task): AiBreakdownResponse {
  const title = todo.title;
  const labels = /email|send|share|invite|notify/i.test(title)
    ? ["Confirm the audience", "Draft the message", "Check names and links", "Send and record follow-ups"]
    : /review|compare|calibrate|research|feedback|analyze/i.test(title)
      ? [
          "Collect source material",
          "Set comparison criteria",
          "Group findings by impact",
          "Record the decision and next action",
        ]
      : /fix|debug|build|implement|code|integrate/i.test(title)
        ? [
            "Define the expected behavior",
            "Trace the affected flow",
            "Implement the smallest change",
            "Verify the result and edge cases",
          ]
        : /book|schedule|plan|meeting/i.test(title)
          ? [
              "Confirm constraints",
              "Find available times",
              "Reserve the best option",
              "Check the calendar and notify participants",
            ]
          : ["Define the outcome", "Gather the required materials", "Complete a first pass", "Review and finalize"];
  const minutes = Math.max(4, todo.estimateMinutes ?? 40);
  return {
    summary:
      "Complete “" +
      title +
      "” in four steps over " +
      minutes +
      " minutes" +
      (todo.dueDate ? " by " + todo.dueDate : "") +
      ".",
    steps: labels.map((label, i) => ({
      id: todo.id + "-" + (i + 1),
      label,
      tone: "pending",
      detail: i === 0 && todo.description ? todo.description : label + " for “" + title + "”.",
      estimateMinutes: Math.floor(minutes / 4) + (i < minutes % 4 ? 1 : 0),
    })),
  };
}

function clock(minutes: number) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
}

export function rankTasks<T extends Pick<Task, "priority" | "dueDate" | "status">>(todos: T[]) {
  const today = localDate(Date.now());
  const urgency = (task: T) => (task.dueDate && task.dueDate < today ? 0 : task.dueDate === today ? 1 : 2);
  return todos.sort(
    (a, b) =>
      urgency(a) - urgency(b) ||
      a.priority.localeCompare(b.priority) ||
      (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z") ||
      Number(b.status === "in_progress") - Number(a.status === "in_progress"),
  );
}

export function briefing(todos: Task[]): AiDailyBriefingResponse {
  const today = localDate(Date.now());
  const focus = rankTasks(todos).slice(0, 3);
  const risks = todos
    .filter((todo) => todo.dueDate && todo.dueDate < today)
    .map((todo) => "Overdue since " + todo.dueDate + " — " + todo.title);
  let start = 9 * 60;
  const suggestions = focus.map((todo) => {
    const length = Math.min(todo.estimateMinutes ?? 30, 90);
    if (start < 13 * 60 && start + length > 12 * 60) start = 13 * 60;
    const block = clock(start) + "–" + clock(start + length) + " · " + todo.title;
    start += length + 15;
    return block;
  });
  return {
    headline: focus.length ? "Start with " + focus[0].title : "Your queue is clear",
    summary: focus.length
      ? "Protect time for " + focus.length + " of " + todos.length + " open tasks today."
      : "Use the space for reflection or capture a new task.",
    focus: focus.map((todo) => ({
      todoId: todo.id,
      reason: todo.priority.toUpperCase() + (todo.dueDate ? " · due " + todo.dueDate : " · next in the queue"),
    })),
    risks,
    suggestions,
  };
}
