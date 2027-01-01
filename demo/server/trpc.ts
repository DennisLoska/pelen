import { initTRPC, StandardSchemaV1Error, TRPCError, type TRPC_ERROR_CODE_KEY } from "@trpc/server";
import type { PromptTemplate, Router } from "@pelen/kit/ai";
import type { AiSettingsService, ChatEngine, UsageService } from "@pelen/kit/chat/server";
import type { EvalEngine, EvalWorkspaces } from "@pelen/kit/eval/server";
import {
  createAiSettingsTrpcRouter,
  createChatTrpcRouter,
  createEvalTrpcRouter,
  createPelenRouter,
  createSystemTrpcRouter,
  createUsageTrpcRouter,
  type PelenTrpcErrorData,
  type SanitizedZodError,
} from "@pelen/kit/rpc/server";
import { getSkill, listSkills } from "@pelen/kit/skills";
import type { SystemSampler } from "@pelen/kit/system/server";
import { z, ZodError } from "zod";
import {
  AiTriageChangeSchema,
  ProjectCreateInputSchema,
  TodoCreateInputSchema,
  TodoFilterInputSchema,
  TodoUpdateInputSchema,
  type Todo,
} from "../shared/types.ts";
import {
  generateDailyBriefing,
  generateTaskBreakdown,
  magicCaptureTodos,
  proposeBacklogTriage,
} from "./ai/actions.ts";
import type { AppMode } from "./ai/router.ts";
import type { TodoRepo } from "./db/todo-repo.ts";
import { createRedactor, type Redactor } from "./security/redact.ts";

export interface PelenEntryPointInfo {
  entryPoint: string;
  category: "ai" | "chat" | "eval" | "rpc" | "server" | "skills" | "system" | "themes" | "ui";
  summary: string;
}

const PELEN_ENTRY_POINTS: readonly PelenEntryPointInfo[] = [
  { entryPoint: "@pelen/kit/ai", category: "ai", summary: "Quota-aware LLM router, agents, guardrails, structured outputs and prompts" },
  { entryPoint: "@pelen/kit/ai/fs", category: "ai", summary: "Markdown prompt directory loader and OpenCode Go auth file discovery" },
  { entryPoint: "@pelen/kit/chat", category: "chat", summary: "Chat protocol events, UI message types, AI settings and usage types" },
  { entryPoint: "@pelen/kit/chat/server", category: "chat", summary: "ChatEngine, AI Settings service, Usage service and store contracts" },
  { entryPoint: "@pelen/kit/chat/fs", category: "chat", summary: "Atomic filesystem-backed chat attachment store" },
  { entryPoint: "@pelen/kit/eval", category: "eval", summary: "Evaluation datasets, cases, scorers, runs and concordance types" },
  { entryPoint: "@pelen/kit/eval/server", category: "eval", summary: "EvalEngine, scorer registry, function targets, adapters and Eval Copilot" },
  { entryPoint: "@pelen/kit/system", category: "system", summary: "Host telemetry snapshot schemas and types" },
  { entryPoint: "@pelen/kit/system/native", category: "system", summary: "Native OS/CPU/RAM/disk/GPU system probe and coalescing sampler" },
  { entryPoint: "@pelen/kit/server", category: "server", summary: "Unified createPelenServer composer, Origin Guard, SSE features and routes" },
  { entryPoint: "@pelen/kit/rpc", category: "rpc", summary: "Isomorphic Zod v4 schemas and typed tRPC v11 client adapters" },
  { entryPoint: "@pelen/kit/rpc/server", category: "rpc", summary: "createPelenTrpc, createPelenRouter, feature sub-routers and Hono Fetch adapter" },
  { entryPoint: "@pelen/kit/skills", category: "skills", summary: "Packaged @pelen/kit Agent Skills catalog and Markdown reader" },
  { entryPoint: "@pelen/kit/themes", category: "themes", summary: "Omarchy themes and inline prepaint script" },
  { entryPoint: "@pelen/kit/ui", category: "ui", summary: "SolidJS UI primitives, chat, eval studio, AI settings and telemetry views" },
];

export interface AppTrpcDeps {
  router: Router;
  mode: AppMode;
  activeProviders: readonly string[];
  prompts: ReadonlyMap<string, PromptTemplate>;
  todoRepo: TodoRepo;
  chatEngine: ChatEngine<undefined>;
  aiSettingsService: AiSettingsService<undefined>;
  usageService: UsageService<undefined>;
  systemSampler: SystemSampler;
  evalWorkspaces: EvalWorkspaces;
  ingestTodosIntoDataset: (datasetId?: string) => ReturnType<EvalEngine["ingest"]>;
  redactor?: Redactor;
}

const MAX_SAFE_MESSAGE_LEN = 500;

const SAFE_DEFAULT_MESSAGES: Readonly<Partial<Record<TRPC_ERROR_CODE_KEY, string>>> = {
  BAD_REQUEST: "Invalid request.",
  UNAUTHORIZED: "Unauthorized.",
  FORBIDDEN: "Forbidden.",
  NOT_FOUND: "Resource not found.",
  METHOD_NOT_SUPPORTED: "Method not supported.",
  TIMEOUT: "Request timed out.",
  CONFLICT: "Request conflict.",
  PRECONDITION_FAILED: "Precondition failed.",
  PAYLOAD_TOO_LARGE: "Request payload too large.",
  UNPROCESSABLE_CONTENT: "Unprocessable request.",
  TOO_MANY_REQUESTS: "Too many requests.",
  CLIENT_CLOSED_REQUEST: "Client closed request.",
  SERVICE_UNAVAILABLE: "Service temporarily unavailable.",
  INTERNAL_SERVER_ERROR: "Internal server error.",
};

function sanitizePath(path: readonly PropertyKey[] | undefined): (string | number)[] {
  if (!Array.isArray(path)) return [];
  return path.map((segment) => (typeof segment === "symbol" ? String(segment) : segment));
}

function extractSanitizedZodError(cause: unknown, redactor: Redactor): SanitizedZodError | null {
  if (cause instanceof ZodError) {
    return {
      issues: cause.issues.map((issue) => ({
        code: String(issue.code),
        path: sanitizePath(issue.path),
        message: redactor.redact(issue.message).slice(0, MAX_SAFE_MESSAGE_LEN),
      })),
    };
  }
  if (cause instanceof StandardSchemaV1Error) {
    return {
      issues: cause.issues.map((issue) => ({
        code: "custom",
        path: sanitizePath(
          issue.path?.map((entry) =>
            typeof entry === "object" && entry !== null && "key" in entry ? entry.key : entry,
          ),
        ),
        message: redactor.redact(issue.message).slice(0, MAX_SAFE_MESSAGE_LEN),
      })),
    };
  }
  return null;
}

function resolveSafeMessage(
  code: TRPC_ERROR_CODE_KEY,
  rawMessage: string,
  cause: unknown,
  hasZodError: boolean,
  redactor: Redactor,
): string {
  const fallback = SAFE_DEFAULT_MESSAGES[code] ?? "Request failed.";
  if (code === "INTERNAL_SERVER_ERROR") {
    return SAFE_DEFAULT_MESSAGES.INTERNAL_SERVER_ERROR!;
  }
  if (code === "BAD_REQUEST" && hasZodError) {
    return "Invalid request input.";
  }
  if (cause instanceof Error && rawMessage === cause.message) {
    return fallback;
  }
  const scrubbed = redactor.redact(rawMessage).trim();
  if (scrubbed.length === 0) {
    return fallback;
  }
  return scrubbed.slice(0, MAX_SAFE_MESSAGE_LEN);
}

function mapRepoError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof Error) {
    if (error.message === "Todo not found") {
      throw new TRPCError({ code: "NOT_FOUND", message: "Todo not found." });
    }
    if (error.message === "A task cannot be its own ancestor") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "A task cannot be its own ancestor." });
    }
  }
  throw error;
}

export function createAppTrpcRouter(deps: AppTrpcDeps) {
  const redactor = deps.redactor ?? createRedactor(process.env);
  const t = initTRPC.context<Record<string, unknown>>().create({
    isDev: false,
    errorFormatter({ shape, error }) {
      const zodError = error.code === "BAD_REQUEST" ? extractSanitizedZodError(error.cause, redactor) : null;
      const message = resolveSafeMessage(error.code, error.message, error.cause, zodError !== null, redactor);
      const data: PelenTrpcErrorData = {
        code: shape.data.code,
        httpStatus: shape.data.httpStatus,
        ...(shape.data.path !== undefined ? { path: shape.data.path } : {}),
        ...(zodError !== null ? { zodError } : {}),
      };
      return {
        code: shape.code,
        message,
        data,
      };
    },
  });
  const procedure = t.procedure;

  const pelenRouter = createPelenRouter(
    {
      chat: createChatTrpcRouter({ engine: deps.chatEngine, trpc: t }),
      aiSettings: createAiSettingsTrpcRouter({ service: deps.aiSettingsService, trpc: t }),
      usage: createUsageTrpcRouter({ service: deps.usageService, trpc: t }),
      system: createSystemTrpcRouter({ sampler: deps.systemSampler, trpc: t }),
      eval: createEvalTrpcRouter({ workspaces: deps.evalWorkspaces, trpc: t }),
    },
    t,
  );

  const domainRouter = t.router({
    todos: t.router({
      list: procedure
        .input(TodoFilterInputSchema.optional())
        .query(({ input }) => deps.todoRepo.listTodos(input)),

      get: procedure
        .input(z.object({ id: z.string().min(1) }))
        .query(({ input }) => deps.todoRepo.getTodo(input.id)),

      create: procedure
        .input(TodoCreateInputSchema)
        .mutation(({ input }) => deps.todoRepo.createTodo(input)),

      update: procedure
        .input(
          z.object({
            id: z.string().min(1),
            patch: TodoUpdateInputSchema,
            note: z.string().optional(),
          }),
        )
        .mutation(({ input }) => {
          try {
            return deps.todoRepo.updateTodo(input.id, input.patch, "user", input.note ?? null);
          } catch (error) {
            mapRepoError(error);
          }
        }),

      delete: procedure
        .input(z.object({ id: z.string().min(1) }))
        .mutation(({ input }) => ({ deleted: deps.todoRepo.deleteTodo(input.id) })),

      complete: procedure
        .input(z.object({ id: z.string().min(1) }))
        .mutation(({ input }) => {
          try {
            return deps.todoRepo.updateTodo(input.id, { status: "done" }, "user", "Marked complete");
          } catch (error) {
            mapRepoError(error);
          }
        }),

      bulkApplyTriage: procedure
        .input(
          z.object({
            changes: z.array(AiTriageChangeSchema),
            note: z.string().optional(),
          }),
        )
        .mutation(({ input }) => {
          try {
            return deps.todoRepo.bulkApplyTriage(input.changes, input.note);
          } catch (error) {
            mapRepoError(error);
          }
        }),

      activity: procedure
        .input(
          z
            .object({
              todoId: z.string().min(1).optional(),
              limit: z.int().nonnegative().max(200).optional(),
            })
            .optional(),
        )
        .query(({ input }) => deps.todoRepo.listActivity(input)),

      analytics: procedure.query(() => deps.todoRepo.getAnalytics()),
    }),

    projects: t.router({
      list: procedure.query(() => deps.todoRepo.listProjects()),

      create: procedure
        .input(ProjectCreateInputSchema)
        .mutation(({ input }) => deps.todoRepo.createProject(input)),

      delete: procedure
        .input(z.object({ id: z.string().min(1) }))
        .mutation(({ input }) => ({ deleted: deps.todoRepo.deleteProject(input.id) })),
    }),

    aiActions: t.router({
      magicCapture: procedure
        .input(
          z.object({
            text: z.string().trim().min(1),
            autoCreate: z.boolean().optional(),
          }),
        )
        .mutation(async ({ input, signal }) => {
          const result = await magicCaptureTodos(
            { router: deps.router, todoRepo: deps.todoRepo, prompts: deps.prompts, signal },
            input.text,
          );
          const createdTodos: Todo[] = input.autoCreate
            ? result.tasks.map((task) => deps.todoRepo.createTodo(task, "ai"))
            : [];
          return { result, createdTodos };
        }),

      proposeTriage: procedure.mutation(async ({ signal }) =>
        proposeBacklogTriage({
          router: deps.router,
          todoRepo: deps.todoRepo,
          prompts: deps.prompts,
          signal,
        }),
      ),

      breakdownTodo: procedure
        .input(
          z.object({
            todoId: z.string().min(1),
            save: z.boolean().optional(),
          }),
        )
        .mutation(async ({ input, signal }) => {
          const existing = deps.todoRepo.getTodo(input.todoId);
          if (!existing) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Todo not found." });
          }
          const breakdown = await generateTaskBreakdown(
            { router: deps.router, todoRepo: deps.todoRepo, prompts: deps.prompts, signal },
            input.todoId,
          );
          const todo =
            input.save === false
              ? existing
              : deps.todoRepo.updateTodo(
                  input.todoId,
                  { aiSummary: breakdown.summary, aiPlan: breakdown.steps },
                  "ai",
                  "Generated AI task breakdown",
                );
          return { breakdown, todo };
        }),

      dailyBriefing: procedure.mutation(async ({ signal }) =>
        generateDailyBriefing({
          router: deps.router,
          todoRepo: deps.todoRepo,
          prompts: deps.prompts,
          signal,
        }),
      ),
    }),

    workspace: t.router({
      meta: procedure.query(() => ({
        mode: deps.mode,
        activeProviders: [...deps.activeProviders],
        dbStats: deps.todoRepo.getDbStats(),
        prompts: [...deps.prompts.entries()].map(([name, template]) => ({
          name,
          meta: template.meta,
          body: template.body,
        })),
        skills: [...listSkills()],
        pelenEntryPoints: [...PELEN_ENTRY_POINTS],
      })),

      skillDetail: procedure
        .input(z.object({ name: z.string().min(1) }))
        .query(({ input }) => getSkill(input.name) ?? null),

      ingestTodosToEval: procedure
        .input(z.object({ datasetId: z.string().min(1).optional() }).optional())
        .mutation(({ input }) => deps.ingestTodosIntoDataset(input?.datasetId)),
    }),
  });

  return t.mergeRouters(pelenRouter, domainRouter);
}

export type AppRouter = ReturnType<typeof createAppTrpcRouter>;
