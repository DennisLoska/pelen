import { z } from "zod";

const id = z.string().min(1);
const title = z.string().trim().min(1);
const timestamp = z.int().nonnegative();
const minutes = z.int().positive();
const tags = z.array(z.string().trim().min(1));

export const TodoStatusSchema = z.enum(["inbox", "todo", "in_progress", "review", "done", "archived"]);
export const TodoPrioritySchema = z.enum(["p0", "p1", "p2", "p3"]);
export const EnergyLevelSchema = z.enum(["low", "medium", "high"]);
export type TodoStatus = z.infer<typeof TodoStatusSchema>;
export type TodoPriority = z.infer<typeof TodoPrioritySchema>;
export type EnergyLevel = z.infer<typeof EnergyLevelSchema>;

export const AiPlanStepSchema = z.object({
  id,
  label: title,
  detail: z.string().optional(),
  estimateMinutes: minutes.optional(),
  tone: z.enum(["pending", "running", "success", "warning", "error"]),
});
export type AiPlanStep = z.infer<typeof AiPlanStepSchema>;

export const ProjectSchema = z.object({
  id,
  name: title,
  slug: title,
  colorToken: z.string().regex(/^--[a-zA-Z0-9_-]+$/),
  description: z.string(),
  createdAt: timestamp,
});
export const ProjectCreateInputSchema = ProjectSchema.pick({ name: true, colorToken: true, description: true })
  .partial({ colorToken: true, description: true });
export type Project = z.infer<typeof ProjectSchema>;
export type ProjectCreateInput = z.infer<typeof ProjectCreateInputSchema>;

export const TodoSchema = z.object({
  id,
  title,
  description: z.string(),
  status: TodoStatusSchema,
  priority: TodoPrioritySchema,
  tags,
  dueDate: z.iso.date().nullable(),
  estimateMinutes: minutes.nullable(),
  energyLevel: EnergyLevelSchema,
  projectId: id.nullable(),
  parentId: id.nullable(),
  position: z.number(),
  aiSummary: z.string().nullable(),
  aiPlan: z.array(AiPlanStepSchema),
  createdAt: timestamp,
  updatedAt: timestamp,
  completedAt: timestamp.nullable(),
});
export const TodoUpdateInputSchema = TodoSchema.omit({
  id: true, createdAt: true, updatedAt: true, completedAt: true,
}).partial();
export const TodoCreateInputSchema = TodoUpdateInputSchema.required({ title: true });
export const TodoFilterInputSchema = z.object({
  status: z.union([TodoStatusSchema, z.array(TodoStatusSchema)]).optional(),
  priority: z.union([TodoPrioritySchema, z.array(TodoPrioritySchema)]).optional(),
  projectId: id.nullable().optional(),
  parentId: id.nullable().optional(),
  energyLevel: EnergyLevelSchema.optional(),
  tags: tags.optional(),
  search: z.string().trim().optional(),
  dueFrom: z.iso.date().optional(),
  dueTo: z.iso.date().optional(),
  overdue: z.boolean().optional(),
  limit: z.int().nonnegative().optional(),
});
export type Todo = z.infer<typeof TodoSchema>;
export type TodoCreateInput = z.infer<typeof TodoCreateInputSchema>;
export type TodoUpdateInput = z.infer<typeof TodoUpdateInputSchema>;
export type TodoFilterInput = z.infer<typeof TodoFilterInputSchema>;

const snapshot = z.record(z.string(), z.unknown()).nullable();
export const TodoActivitySchema = z.object({
  id,
  todoId: id,
  actor: z.enum(["user", "ai"]),
  action: title,
  before: snapshot,
  after: snapshot,
  note: z.string().nullable(),
  createdAt: timestamp,
});
export type TodoActivity = z.infer<typeof TodoActivitySchema>;

export const MagicCaptureTaskSchema = TodoSchema.pick({
  title: true, description: true, priority: true, tags: true, dueDate: true,
  estimateMinutes: true, energyLevel: true, projectId: true,
});
export const MagicCaptureResponseSchema = z.object({ tasks: z.array(MagicCaptureTaskSchema) });
export const AiTriageChangeSchema = z.object({
  todoId: id,
  patch: TodoUpdateInputSchema.pick({
    status: true, priority: true, tags: true, projectId: true, dueDate: true,
    estimateMinutes: true, energyLevel: true, aiSummary: true,
  }),
  reason: title,
});
export const AiTriageResponseSchema = z.object({ changes: z.array(AiTriageChangeSchema) });
export const AiBreakdownResponseSchema = z.object({
  summary: title,
  steps: z.array(AiPlanStepSchema).min(1),
});
export const AiDailyBriefingResponseSchema = z.object({
  headline: title,
  summary: title,
  focus: z.array(z.object({ todoId: id, reason: title })),
  risks: z.array(z.string()),
  suggestions: z.array(z.string()),
});
export type MagicCaptureTask = z.infer<typeof MagicCaptureTaskSchema>;
export type MagicCaptureResponse = z.infer<typeof MagicCaptureResponseSchema>;
export type AiTriageChange = z.infer<typeof AiTriageChangeSchema>;
export type AiTriageResponse = z.infer<typeof AiTriageResponseSchema>;
export type AiBreakdownResponse = z.infer<typeof AiBreakdownResponseSchema>;
export type AiDailyBriefingResponse = z.infer<typeof AiDailyBriefingResponseSchema>;

const count = z.int().nonnegative();
export const TodoAnalyticsSchema = z.object({
  total: count,
  completed: count,
  active: count,
  completionRate: z.number().min(0).max(1),
  byStatus: z.record(TodoStatusSchema, count),
  byPriority: z.record(TodoPrioritySchema, count),
  byProject: z.array(z.object({ projectId: id.nullable(), name: title, total: count, completed: count })),
  dailyVelocity: z.array(z.object({ date: z.iso.date(), completed: count })),
  overdueCount: count,
  totalEstimateMinutes: count,
  avgEstimateMinutes: z.number().nonnegative(),
  recentActivity: z.array(TodoActivitySchema),
});
export type TodoAnalytics = z.infer<typeof TodoAnalyticsSchema>;

export const DbStatsSchema = z.object({
  dbPath: z.string(),
  fileSizeBytes: count,
  tables: z.array(z.object({ name: z.string(), rowCount: count })),
});
export type DbStats = z.infer<typeof DbStatsSchema>;
