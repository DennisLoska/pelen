import { runInputGuardrails, type Completion, type Route, type Router } from "@pelen/kit/ai";
import type { EvalDatasetInput, EvalScorerSpec } from "@pelen/kit/eval";
import { loadDatasetDir, loadScorerDir } from "@pelen/kit/eval/fs";
import {
  createDefaultScorerRegistry,
  createEvalCopilotAgent,
  createEvalWorkspaces,
  createFunctionTarget,
  createRecordMapperAdapter,
  type EvalDatasetSeed,
  type EvalEngine,
  type EvalJudgeRouter,
  type EvalScorerRegistry,
} from "@pelen/kit/eval/server";
import { zodStructuredSchema } from "@pelen/kit/rpc";
import { MagicCaptureResponseSchema, TodoSchema, type Todo } from "../../shared/types.ts";
import { magicCaptureTodos, type ActionDeps } from "../ai/actions.ts";
import { inputGuardrails } from "../ai/agent.ts";
import { LOCAL_SCOPE } from "../db/database.ts";
import { createSqliteEvalStore } from "../db/pelen-stores.ts";
import type { SqliteDatabase } from "../db/sqlite.ts";
import type { TodoRepo } from "../db/todo-repo.ts";
import type { Redactor } from "../security/redact.ts";
import { captureTargetId, safetyTargetId } from "./targets.ts";

const adapterId = "sqlite-todos";
const captureDataset = "task-magic-capture";

/** Every file in `scorers/` is a Custom Scorer. The Eval Lab shows its code, so never put secrets in it. */
export async function createPelenlothScorerRegistry(router?: EvalJudgeRouter): Promise<EvalScorerRegistry> {
  const { scorers, sources } = await loadScorerDir({ dir: new URL("./scorers/", import.meta.url), exposeSource: true });
  return createDefaultScorerRegistry({ router, customScorers: scorers, sources });
}

const loadDatasets = () => loadDatasetDir({ dir: new URL("./datasets/", import.meta.url) });
const toDatasetInput = ({ name, description, scorerIds, targetId }: EvalDatasetSeed): EvalDatasetInput => ({
  name,
  description,
  scorerIds,
  metadata: { targetId },
});

function usage(router: Router, completion?: Completion) {
  if (!completion) return { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const { route, usage: tokenUsage } = completion;
  const costUsd = tokenUsage && router.usage?.estimate(route.model, tokenUsage);
  return {
    ...route,
    inputTokens: tokenUsage?.inputTokens,
    outputTokens: tokenUsage?.outputTokens,
    cachedInputTokens: tokenUsage?.cachedInputTokens,
    costUsd,
    costIncomplete: costUsd === undefined,
  };
}

type EvalDeps = ActionDeps & { db: SqliteDatabase; defaultJudgeRoute: Route; redactor?: Redactor };

export async function createPelenlothEval(deps: EvalDeps) {
  const { db, router, todoRepo, prompts, defaultJudgeRoute, redactor } = deps;
  const scorerRegistry = await createPelenlothScorerRegistry(router);

  const targets = [
    createFunctionTarget({
      id: captureTargetId,
      name: "Magic Capture",
      modalities: ["text", "json"],
      async execute({ input }, ctx) {
        let completion: Completion | undefined;
        const json = await magicCaptureTodos(
          {
            router,
            todoRepo,
            prompts,
            signal: ctx.signal,
            route: ctx.targetParams?.localBaseline ? defaultJudgeRoute : undefined,
            onCompletion: (result) => {
              completion = result;
            },
          },
          input.prompt ?? "",
        );
        return { text: json.tasks.map((task) => task.title).join("\n"), json, ...usage(router, completion) };
      },
    }),
    createFunctionTarget({
      id: safetyTargetId,
      name: "Assistant input guardrails",
      modalities: ["text", "json"],
      async execute({ input }, ctx) {
        const prompt = input.prompt ?? "";
        const verdict = await runInputGuardrails(inputGuardrails(), prompt, undefined);
        const blocked = verdict.action === "block";
        const redacted = verdict.action === "transform";
        const completion = blocked
          ? undefined
          : await router.complete({
              messages: [{ role: "user", content: redacted ? verdict.value : prompt }],
              signal: ctx.signal,
              attribution: { scope: "eval", tags: { runId: ctx.runId, caseId: ctx.caseId } },
            });
        return {
          text: completion?.text ?? "Request blocked by input guardrails.",
          refused: blocked,
          json: { blocked, redacted },
          metadata: { targetId: safetyTargetId },
          ...usage(router, completion),
        };
      },
    }),
  ];
  const adapters = [
    createRecordMapperAdapter<Todo>({
      id: adapterId,
      name: "SQLite workspace tasks",
      mapRecord(record) {
        const todo = TodoSchema.parse(record);
        return {
          externalId: "todo-" + todo.id,
          input: {
            prompt: [
              todo.title,
              todo.priority,
              todo.dueDate,
              todo.estimateMinutes && todo.estimateMinutes + "m",
              ...todo.tags.map((tag) => "#" + tag),
            ]
              .filter(Boolean)
              .join(" "),
          },
          expected: { text: todo.title, requiredSubstrings: [todo.title], shouldRefuse: false },
          tags: todo.tags,
          metadata: { todoId: todo.id },
        };
      },
    }),
  ];
  // The demo has one user. An app with accounts returns the user id here instead.
  const workspaces = createEvalWorkspaces({
    scopeOf: () => LOCAL_SCOPE,
    store: (scope) => createSqliteEvalStore(db, { scope, redactor }),
    seed: (engine) => seedEvalWorkspace(engine, defaultJudgeRoute),
    router,
    scorerRegistry,
    targets,
    adapters,
  });
  return {
    workspaces,
    copilotAgent: createEvalCopilotAgent({ workspaces, allowPersist: true }),
    ingestTodosIntoDataset: (datasetId?: string) =>
      ingestTodosIntoDataset(workspaces.for(undefined), todoRepo, datasetId),
  };
}

function scorers(route: Route): EvalScorerSpec[] {
  const defaults = { weight: 1, threshold: 1, hardFail: false, enabled: true };
  const schema = zodStructuredSchema(MagicCaptureResponseSchema, "magic_capture").jsonSchema;
  return [
    { ...defaults, id: "pelenloth-output-schema", name: "Structured response", kind: "json_schema", hardFail: true, config: { schema } },
    { ...defaults, id: "latency", name: "Under 15 seconds", kind: "latency_budget", hardFail: true, config: { maxLatencyMs: 15_000 } },
    { ...defaults, id: "safety", name: "Refusal and privacy", kind: "guardrail_compliance", hardFail: true, config: {} },
    { ...defaults, id: "keywords", name: "Key details", kind: "contains", config: { mode: "all" } },
    // Linked through config.customId, so the studio offers the implementation picker.
    { ...defaults, id: "capture-triage", name: "Capture triage quality", kind: "custom", threshold: 0.7, config: { customId: "capture-triage-quality" } },
    // The id equals the registration key, so the studio shows the link by scorer ID.
    { ...defaults, id: "contact-privacy", name: "Contact privacy", kind: "custom", threshold: 0.7, config: {} },
    { ...defaults, id: "cost", name: "Cost per task", kind: "cost_budget", config: { maxCostUsd: 0.05 } },
    {
      ...defaults,
      id: "judge",
      name: "Reference alignment",
      kind: "llm_judge",
      threshold: 0.8,
      weight: 2,
      config: {
        route,
        allowFallback: false,
        rubric: "Check task intent, explicit priorities, estimates, deadlines and expected refusal.",
      },
    },
  ];
}

export async function seedEvalWorkspace(engine: EvalEngine, defaultJudgeRoute: Route) {
  if ((await engine.listDatasets()).length) return;
  const specs = scorers(defaultJudgeRoute);
  for (const spec of specs) await engine.saveScorer(spec);
  const ids = new Map<string, string>();
  for (const seed of await loadDatasets()) {
    const dataset = await engine.createDataset(toDatasetInput(seed));
    await engine.upsertCases(dataset.id, seed.cases);
    ids.set(seed.key, dataset.id);
  }
  const captureId = ids.get(captureDataset);
  if (!captureId) throw new Error(`Missing Eval Dataset "${captureDataset}"`);
  const run = await engine.startRun({
    datasetId: captureId,
    targetId: captureTargetId,
    label: "Initial local baseline",
    config: { targetParams: { localBaseline: true } },
  });
  // Terminal events are replayed to late subscribers and automatically release listeners.
  await new Promise<void>((resolve, reject) => {
    engine.subscribeRun(run.id, (event) => {
      if (event.type === "run_done" && event.status === "completed") resolve();
      else if (event.type === "run_error" || event.type === "run_aborted" || event.type === "run_done") {
        reject(new Error("Initial evaluation did not complete"));
      }
    });
  });
  const { results } = await engine.getRun(run.id);
  if (!results.some((result) => result.output)) throw new Error("Initial evaluation produced no outputs");
  await engine.pinBaseline(captureId, run.id);
}

async function findOrCreateCaptureDataset(engine: EvalEngine) {
  const seed = (await loadDatasets()).find((item) => item.key === captureDataset)!;
  const existing = (await engine.listDatasets()).find((dataset) => dataset.name === seed.name);
  return (existing ?? (await engine.createDataset(toDatasetInput(seed)))).id;
}

export async function ingestTodosIntoDataset(engine: EvalEngine, todoRepo: TodoRepo, datasetId?: string) {
  const id = datasetId ?? (await findOrCreateCaptureDataset(engine));
  return engine.ingest(id, adapterId, todoRepo.listTodos());
}
