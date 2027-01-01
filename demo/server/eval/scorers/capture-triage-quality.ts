import type { EvalTargetOutput } from "@pelen/kit/eval";
import { defineCustomScorer } from "@pelen/kit/eval/server";
import { isRecord } from "./_shared/is-record.ts";

const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const unique = (values: string[]) => [...new Set(values)];

/** Full marks when every expected item was found, otherwise a partial score naming what is missing. */
function coverage(expected: string[], found: (item: string) => boolean) {
  const missing = expected.filter((item) => !found(item));
  return missing.length === 0 || { score: 1 - missing.length / expected.length, reason: `Missing: ${missing.join(", ")}.` };
}

function readTasks(output: EvalTargetOutput) {
  const tasks = isRecord(output.json) && Array.isArray(output.json.tasks) ? output.json.tasks : [];
  return tasks.filter(isRecord).map((task) => ({
    title: typeof task.title === "string" ? task.title.trim() : "",
    priority: task.priority,
    tags: Array.isArray(task.tags) ? task.tags.map((tag) => String(tag).replace(/^#/, "").toLowerCase()) : [],
    minutes: typeof task.estimateMinutes === "number" ? task.estimateMinutes : undefined,
  }));
}

export default defineCustomScorer({
  name: "Capture triage quality",
  description: "Checks that Magic Capture turns a note into clear tasks without losing its details.",
  parameters: {
    maxTasks: { type: "number", label: "Maximum tasks", default: 6, min: 1, max: 20, integer: true, unit: "tasks" },
    maxTitleWords: { type: "number", label: "Maximum title words", default: 10, min: 3, max: 30, integer: true, unit: "words" },
    estimateToleranceMinutes: { type: "number", label: "Estimate tolerance", default: 15, min: 0, max: 120, integer: true, unit: "min" },
    checkTags: { type: "boolean", label: "Check tags", description: "Turn off to ignore hashtags.", default: true },
    urgentPriority: {
      type: "enum",
      label: "Priority for urgent notes",
      default: "p0",
      options: [{ value: "p0", label: "P0" }, { value: "p1", label: "P1" }],
    },
    vagueWords: {
      type: "string_list",
      label: "Vague words",
      description: "Titles must not contain these.",
      default: ["stuff", "things", "misc", "todo"],
      maxItems: 30,
    },
    requiredPrefix: {
      type: "string",
      label: "Required title prefix",
      description: "Leave empty to allow any title.",
      default: "",
      maxLength: 40,
    },
  },
  rules: {
    "task-count": { label: "Finds a sensible number of tasks", description: "At least one task and no more than the maximum.", required: true, weight: 2 },
    "clear-titles": { label: "Titles are short and specific", description: "No vague words, hashtags or priority codes left in the title.", weight: 2 },
    "priority-kept": { label: "Priority is preserved", description: "p0 to p3, ASAP and urgent carry over. Skipped when the note names none.", weight: 2 },
    "tags-kept": { label: "Tags are preserved", description: "Every hashtag appears on a task. Skipped when the note has none." },
    "estimate-kept": { label: "Estimates are preserved", description: "Durations such as 20m or 2h match within the tolerance. Skipped when the note has none." },
  },
  notes: "Fast and deterministic: no model call.\nSafety target outputs are not graded.",
  example: {
    prompt: "Fix the checkout regression ASAP #payments 1h; send the release notes p2 #launch 20m",
    outputText: "Fix the checkout regression\nSend the release notes",
    outputJson: {
      tasks: [
        { title: "Fix the checkout regression", priority: "p0", tags: ["payments"], estimateMinutes: 60 },
        { title: "Send the release notes", priority: "p2", tags: ["launch"], estimateMinutes: 20 },
      ],
    },
  },
  grade({ evalCase, output, config }) {
    if (isRecord(output.json) && typeof output.json.blocked === "boolean") {
      return { checks: { "task-count": null, "clear-titles": null, "priority-kept": null, "tags-kept": null, "estimate-kept": null } };
    }
    const prompt = evalCase.input.prompt ?? "";
    const tasks = readTasks(output);
    const vague = config.vagueWords.map(plain).filter(Boolean);
    const prefix = config.requiredPrefix.toLowerCase();
    const isClear = (title: string) =>
      title.length > 0 &&
      title.split(/\s+/).length <= config.maxTitleWords &&
      title.toLowerCase().startsWith(prefix) &&
      !/(?:^|\s)#[\p{L}\p{N}]/u.test(title) &&
      !/\bp[0-3]\b/i.test(title) &&
      !vague.some((word) => ` ${plain(title)} `.includes(` ${word} `));
    const priorities = unique([
      ...Array.from(prompt.matchAll(/\bp[0-3]\b/gi), ([match]) => match.toLowerCase()),
      ...(/\b(?:asap|urgent)\b/i.test(prompt) ? [config.urgentPriority] : []),
    ]);
    const tags = config.checkTags
      ? unique(Array.from(prompt.matchAll(/#([\p{L}\p{N}_-]+)/gu), (match) => match[1]!.toLowerCase()))
      : [];
    const estimates = unique(
      Array.from(prompt.matchAll(/\b(\d+(?:\.\d+)?)\s?(m|min|mins|minutes|h|hr|hrs|hour|hours)\b/gi), (match) =>
        String(Number(match[1]) * (match[2]!.toLowerCase().startsWith("h") ? 60 : 1))),
    );
    return {
      checks: {
        "task-count":
          (tasks.length >= 1 && tasks.length <= config.maxTasks) || { score: 0, reason: `Found ${tasks.length} tasks.` },
        "clear-titles": tasks.length > 0 ? coverage(tasks.map((task) => task.title), isClear) : null,
        "priority-kept": priorities.length > 0 ? coverage(priorities, (item) => tasks.some((task) => task.priority === item)) : null,
        "tags-kept": tags.length > 0 ? coverage(tags, (tag) => tasks.some((task) => task.tags.includes(tag))) : null,
        "estimate-kept":
          estimates.length > 0
            ? coverage(estimates, (minutes) =>
                tasks.some((task) => task.minutes !== undefined && Math.abs(task.minutes - Number(minutes)) <= config.estimateToleranceMinutes))
            : null,
      },
    };
  },
});
