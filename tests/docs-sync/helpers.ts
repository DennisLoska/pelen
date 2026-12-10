import {
  componentsJson,
  createMemoryContext,
  markdown,
  runDocsCheck,
  source,
  type DocsFinding,
  type DocsSyncContext,
  type GateId,
  type MemoryContextOptions,
} from "../../scripts/lib/docs-sync/index.mjs";

export const FIXTURE_CORPUS = [
  markdown({ id: "docs", globs: ["docs/**/*.md"], snippets: true, documents: true, published: false }),
  componentsJson({ path: "docs/components.json" }),
  source({ id: "code", globs: ["src/**/*.{ts,tsx}"] }),
];

export function fixtureContext(
  files: Record<string, string>,
  overrides: Omit<MemoryContextOptions, "files"> = {},
): DocsSyncContext {
  return createMemoryContext({ ...overrides, files, config: { corpus: FIXTURE_CORPUS, ...overrides.config } });
}

export async function findingsOf(gate: GateId, ctx: DocsSyncContext): Promise<DocsFinding[]> {
  return [...(await runDocsCheck(ctx, { gates: [gate] })).findings];
}

export const pick = (f: DocsFinding) => ({
  gate: f.gate, severity: f.severity, code: f.code, file: f.file, line: f.line, column: f.column,
});

export const md = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
