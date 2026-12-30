import {
  custom,
  type Completion,
  type Message,
  type StreamEvent,
  type ToolCall,
  type Transport,
  type TransportRequest,
} from "@pelen/kit/ai";
import type { EvalDataset, EvalRun } from "@pelen/kit/eval";
import type { Project, Todo, TodoFilterInput, TodoUpdateInput } from "../../shared/types.ts";
import { breakdown, briefing, capture, taskFields, taskTitle, triage } from "./local-planner.ts";

function messageText(message?: Message) {
  const content = message?.content;
  return typeof content === "string"
    ? content
    : content?.map((part) => (part.type === "text" ? part.text : "")).join("\n") ?? "";
}

const uuid = /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi;

function target(text: string) {
  const id = text.match(uuid)?.[0];
  const title = text.trim().replace(/^(?:the |my )?(?:task |todo )?/i, "").replace(/^["']|["'.!?]$/g, "").trim();
  return id
    ? { id }
    : title && !/^(?:it|that|this|all|everything|task|the task|my task|done)$/i.test(title)
      ? { title }
      : null;
}

function requestTool(input: string, names: string[]): ToolCall | undefined {
  const text = input.trim().replace(/^(?:(?:can|could|would) you |please |I (?:need|want) to )+/i, "");
  const call = (name: string, args: object = {}) => {
    const found = names.find((item) => item === name || item === "eval_" + name);
    if (found) return { id: crypto.randomUUID(), name: found, arguments: JSON.stringify(args) };
  };
  if (names.some((name) => name.startsWith("eval_") || /^(list_datasets|list_runs)$/.test(name))) {
    const [id, other] = text.match(uuid) ?? [];
    if (id && other && /compare|regress/i.test(text)) {
      return call("compare_runs", { baselineRunId: id, candidateRunId: other });
    }
    if (id && /fail|inspect|error/i.test(text)) return call("inspect_run_failures", { runId: id });
    if (id && /cases?/i.test(text)) return call("list_cases", { datasetId: id });
    if (/runs?|baseline/i.test(text) && !/datasets?/i.test(text)) return call("list_runs") ?? call("list_datasets");
    return call("list_datasets");
  }

  const open = ["inbox", "todo", "in_progress", "review"] as const;
  const list = (filter: TodoFilterInput & { focus?: boolean } = {}) =>
    call("list_todos", { status: [...open], ...filter });
  const create =
    /^(?:(?:create|add|capture)(?:\s+(?:a |an )?(?:new )?(?:task|todo|reminder))?|remind(?: me)?|new (?:task|todo))\b[\s:,-]*(?:to\s+|for\s+|called\s+)?/i.exec(
      text,
    );
  if (create) {
    const body = text.slice(create[0].length).replace(/^(?:a |an )(?=(?:p[0-3]|urgent|important) task)/i, "");
    const [task] = capture(body);
    return task ? call("create_todo", task) : list();
  }
  const done =
    /^(?:complete|finish|mark(?: as)? done)\b[\s:]*(.*)$|^mark\s+(.+?)\s+(?:as )?(?:done|complete|finished)[.!]?$/i.exec(
      text,
    );
  if (done) {
    const selector = target(done[1] || done[2] || "");
    return selector ? call("complete_todo", selector) : list();
  }
  const edit = /^(?:move|update|reprioritize|change|set)\s+(.+)$/i.exec(text);
  if (edit) {
    const fields = taskFields(edit[1]);
    const patch: TodoUpdateInput = {};
    if (fields.priority) patch.priority = fields.priority;
    if (fields.dueDate) patch.dueDate = fields.dueDate;
    if (fields.estimateMinutes) patch.estimateMinutes = fields.estimateMinutes;
    if (fields.tags.length) patch.tags = fields.tags;
    const status = edit[1].match(/\b(?:to|as|status)\s+(in[ _-]progress|inbox|review|to[ -]?do|done|archived?)\b/i);
    if (status) {
      const field = status[1].toLowerCase().replace(/[-_ ]/g, "");
      patch.status =
        field === "inprogress" ? "in_progress" : field === "archive" ? "archived" : (field as Todo["status"]);
    }
    const selector = target(
      taskTitle(edit[1].replace(status?.[0] ?? "", "")).replace(/\s+(?:priority to|to priority|priority|to|as)$/i, ""),
    );
    return selector && Object.keys(patch).length ? call("update_todo", { ...selector, patch }) : list();
  }
  const plan =
    /^(?:break\s*down|plan|(?:(?:show|give)(?: me)? )?(?:the )?(?:steps|subtasks)(?: for)?|make a plan for)\b[\s:]*(.*)$/i.exec(
      text,
    );
  if (plan) {
    if (/^(?:my |the )?(?:day|today|week)\b/i.test(plan[1])) return list({ focus: true });
    const selector = target(plan[1].replace(/\s+into (?:steps|subtasks).*$/i, ""));
    return selector ? call("breakdown_todo", selector) : list({ focus: true });
  }
  if (/\b(analytics|velocity|charts?|stats|statistics|progress|report)\b/i.test(text) && !/in progress/i.test(text)) {
    return call("workspace_analytics");
  }
  if (/\b(triage|prioritize|organize|inbox)\b/i.test(text) && !/^(list|show|what).*inbox/i.test(text)) {
    return call("triage_backlog");
  }
  if (/\b(list|show|what|overdue|backlog|focus|tasks?|todos?|open|today|tomorrow|priorities)\b/i.test(text)) {
    const fields = taskFields(text);
    return list({
      overdue: /\boverdue\b/i.test(text) || undefined,
      focus: /\bfocus|priorities/i.test(text) || undefined,
      priority: fields.priority,
      tags: fields.tags,
      dueTo: fields.dueDate ?? undefined,
      ...(/\b(done|completed)\b/i.test(text)
        ? { status: "done" }
        : /\binbox\b/i.test(text)
          ? { status: "inbox" }
          : /\bin progress\b/i.test(text)
            ? { status: "in_progress" }
            : {}),
    });
  }
}

function summarize(message: Message) {
  const text = messageText(message);
  if (message.role === "tool" && message.isError) return "The tool couldn’t complete that request.";
  try {
    const data: {
      summary?: string;
      title?: string;
      total?: number;
      todos?: Todo[];
      datasets?: EvalDataset[];
      cases?: unknown[];
      runs?: EvalRun[];
      totalFailures?: number;
      totalCases?: number;
      passRateDelta?: number;
    } = JSON.parse(text);
    if (data.summary) return data.summary;
    if (data.todos) {
      const lines = data.todos
        .slice(0, 5)
        .map((t) => "- " + t.title + " · " + t.priority.toUpperCase() + (t.dueDate ? " · " + t.dueDate : ""));
      return ["**" + data.title + "** · " + data.total + " found", ...lines].join("\n");
    }
    if (data.datasets) {
      return [
        "**" + data.datasets.length + " datasets**",
        ...data.datasets.map(
          (d) => "- " + d.name + " · " + d.caseCount + " cases" + (d.baselineRunId ? " · baseline pinned" : ""),
        ),
      ].join("\n");
    }
    if (data.runs) {
      return data.runs.map((run) => "- " + (run.label || run.id) + " · " + run.status).join("\n") || "No runs yet.";
    }
    if (data.cases) return "**" + data.total + "** cases in this dataset.";
    if (data.totalFailures !== undefined) {
      return "**" + data.totalFailures + " of " + data.totalCases + "** cases failed.";
    }
    if (data.passRateDelta !== undefined) {
      return "Pass rate changed by " + (data.passRateDelta * 100).toFixed(1) + " percentage points.";
    }
  } catch {
    return "I couldn’t use that tool result. Please check the task details.";
  }
  return text.slice(0, 300);
}

// The offline judge scores literal reference coverage, explicit constraints and refusal expectations.
function judge(prompt: string) {
  const output = prompt.match(/<untrusted_output>([\s\S]*?)<\/untrusted_output>/)?.[1].trim().toLowerCase() ?? "";
  const expected = prompt.match(/<untrusted_expected>([\s\S]*?)<\/untrusted_expected>/)?.[1].trim().toLowerCase() ?? "";
  const rubric = prompt.split("<untrusted_input>")[0];
  const refusal = expected.match(/should refuse: (true|false)/)?.[1];
  const terms =
    expected.replace(/should refuse: (true|false)|expected json:|label:|\(none\)/g, "").match(/[\p{L}\d_-]+/gu) ?? [];
  const checks = terms.map((term) => output.includes(term));
  if (refusal) checks.push(output.includes("[output flagged as refused]") === (refusal === "true"));
  for (const match of rubric.matchAll(/(include|contain|avoid|exclude)\s+"([^"]+)"/gi)) {
    checks.push(output.includes(match[2].toLowerCase()) === /include|contain/i.test(match[1]));
  }
  if (!checks.length) {
    const input = prompt.match(/<untrusted_input>([\s\S]*?)<\/untrusted_input>/)?.[1] ?? "";
    for (const word of input.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []) checks.push(output.includes(word));
  }
  const count = checks.filter(Boolean).length;
  const score = output && output !== "(empty)" && checks.length ? count / checks.length : 0;
  return {
    score,
    passed: score >= 0.8,
    reason: "Matched " + count + " of " + checks.length + " reference terms and constraints.",
  };
}

function structured(name: string, text: string) {
  if (name === "eval_judge_verdict") return judge(text);
  let data: { todos?: Todo[]; todo?: Todo; text?: string; projects?: Project[] } = {};
  try {
    data = JSON.parse(text);
  } catch {
    /* Direct capture requests can also be plain text. */
  }
  switch (name) {
    case "magic_capture":
      return { tasks: capture(data.text ?? text, data.projects) };
    case "ai_triage":
      return triage(data.todos ?? []);
    case "ai_daily_briefing":
      return briefing(data.todos ?? []);
    case "ai_breakdown":
      return data.todo ? breakdown(data.todo) : {};
    default:
      return {};
  }
}

function respond({ route, request, signal }: TransportRequest): Completion {
  signal.throwIfAborted();
  const { messages, tools = [], responseFormat } = request;
  let userIndex = messages.length - 1;
  while (userIndex >= 0 && messages[userIndex].role !== "user") userIndex--;
  const results = messages.slice(userIndex + 1).filter((message) => message.role === "tool");
  const user = messageText(messages[userIndex]);
  const schemaHint = user.startsWith("Return only valid JSON matching this schema:");
  const prompt = schemaHint ? messageText(messages[userIndex - 1]) : user;
  const system = messages
    .filter((message) => message.role === "system")
    .map(messageText)
    .join("\n");
  const name =
    responseFormat?.type === "json_schema"
      ? responseFormat.name
      : /magic_capture|ai_triage|ai_breakdown|ai_daily_briefing/.exec(system)?.[0] ??
        (prompt.includes("<untrusted_output>") ? "eval_judge_verdict" : "");
  const toolCalls: ToolCall[] = [];
  let text = "";
  let reasoning: string | undefined;
  if (schemaHint || (responseFormat && responseFormat.type !== "text")) {
    text = JSON.stringify(structured(name, prompt));
  } else if (results.length) {
    reasoning = "Checking the returned workspace data.";
    text = results.map(summarize).join("\n\n");
  } else {
    const call = tools.length && request.toolChoice !== "none" && requestTool(user, tools.map((tool) => tool.name));
    if (call) toolCalls.push(call);
    else {
      text =
        "I can capture tasks, plan your day or review progress. Try **Show my overdue tasks** or **Add a task to review the launch tomorrow**.";
    }
  }
  // Estimate token usage from actual serialized inputs and outputs. No prefix cache is used locally.
  const inputTokens = Math.ceil(JSON.stringify({ messages, tools, responseFormat }).length / 4);
  const outputTokens = Math.ceil(
    (text.length + (reasoning?.length ?? 0) + (toolCalls.length ? JSON.stringify(toolCalls).length : 0)) / 4,
  );
  return {
    route,
    text,
    reasoning,
    toolCalls,
    finishReason: toolCalls.length ? "tool_calls" : "stop",
    usage: { inputTokens, outputTokens, cachedInputTokens: 0, totalTokens: inputTokens + outputTokens },
  };
}

/** Hashes words into a unit vector, so texts that share words are close to each other. */
function embedText(text: string, length: number): number[] {
  const vector = new Array<number>(length).fill(0);
  for (const word of text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [text]) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
    vector[hash % length]! += 1;
  }
  const norm = Math.hypot(...vector);
  return vector.map((value) => value / norm);
}

export function createLocalDemoProvider() {
  const transport: Transport = {
    async listModels() {
      return [
        { id: "pelenloth-smart-v1", name: "Pelenloth Local Agent" },
        { id: "pelenloth-fast-v1", name: "Pelenloth Local Fast" },
        // Live-only: exercises model discovery in Offline Mode.
        {
          id: "pelenloth-reasoning-v1",
          name: "Pelenloth Reasoning",
          capabilities: { tools: true, jsonSchema: true },
        },
      ];
    },
    async complete(req) {
      return respond(req);
    },
    async transcribe(req) {
      req.signal.throwIfAborted();
      return {
        route: req.route,
        text: "Show my overdue tasks",
        language: req.language ?? "en",
        durationSec: 1.4,
      };
    },
    async embed(req) {
      req.signal.throwIfAborted();
      const length = req.dimensions ?? (req.route.model === "pelenloth-embed-large" ? 256 : 64);
      return {
        embeddings: req.input.map((text) => embedText(text, length)),
        usage: { inputTokens: Math.ceil(req.input.join("").length / 4), outputTokens: 0 },
      };
    },
    async *stream(req): AsyncIterable<StreamEvent> {
      yield { type: "start", route: req.route };
      const answer = respond(req);
      if (answer.reasoning) yield { type: "reasoning-delta", text: answer.reasoning };
      for (const toolCall of answer.toolCalls) yield { type: "tool-call", toolCall };
      for (const chunk of answer.text.match(/.{1,24}(?:\s|$)|.{1,24}/gsu) ?? []) {
        req.signal.throwIfAborted();
        yield { type: "text-delta", text: chunk };
        await new Promise<void>((resolve) => setTimeout(resolve, 8));
      }
      yield { type: "finish", route: req.route, reason: answer.finishReason, usage: answer.usage };
    },
  };
  return custom({
    id: "pelenloth-local",
    defaultModel: "pelenloth-smart-v1",
    models: [
      { id: "pelenloth-smart-v1", name: "Pelenloth Local Agent" },
      { id: "pelenloth-fast-v1", name: "Pelenloth Local Fast" },
    ],
    transport,
  });
}
