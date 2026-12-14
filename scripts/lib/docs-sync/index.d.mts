import type ts from "typescript";

/** Identifier of one Docs Drift Gate. */
export type GateId = "snippets" | "model-ids" | "entry-points" | "claims" | "exports-documented" | "coverage" | "generated" | "site-live";
/** Docs Finding severity: errors fail the check, warnings and notices do not. */
export type Severity = "error" | "warning" | "notice";

/** One gate result. `fix` is always a concrete instruction. */
export interface DocsFinding {
  gate: GateId;
  severity: Severity;
  /** e.g. "MODEL_DEPRECATED", "TS2345". */
  code: string;
  /** Repo-relative POSIX path. */
  file: string;
  /** 1-based. */
  line?: number;
  /** 1-based. */
  column?: number;
  message: string;
  fix: string;
  /** Stable machine key: baseline entry ("exports-documented:<specifier>:<name>", "ui-components::<Name>") or aggregation key (Entry Point specifier). */
  subject?: string;
}

/** A fenced code block (or components.json usage) as a corpus provider exposes it. */
export interface Snippet {
  readonly docPath: string;
  /** First word of the info string (components.json usage: "tsx"). */
  readonly lang: string;
  /** Full trimmed info string. */
  readonly info: string;
  /** Body with the fence indentation removed; ends with "\n" unless empty. */
  readonly code: string;
  /** 1-based doc line of the first body line (components.json: the "usage" key line). */
  readonly line: number;
  /** 1-based doc line of the opening fence (components.json: same as line). */
  readonly fenceLine: number;
  /** Columns removed from each body line (indentation plus blockquote prefix). */
  readonly indent: number;
  /** components.json slug. */
  readonly label?: string;
  /** true for components.json usage: directives are not parsed and it is always its own module. */
  readonly standalone: boolean;
}

/** One fenced block found by the line scanner. */
export interface FenceBlock { info: string; fenceLine: number; line: number; endLine: number; indent: number; code: string; }

/** Where a Docs Corpus document is published (false: repository only). */
export type Published = false | "site" | "npm" | "npm+site";
/** One document of the Docs Corpus. */
export interface CorpusDocument {
  path: string;
  providerId: string;
  kind: "markdown" | "components-json" | "source" | "generated";
  text: string;
  flags: { snippets: boolean; documents: boolean; published: Published };
  /** [] when flags.snippets is false. */
  snippets(): readonly Snippet[];
  /** Generated providers (#83) may assert documented names directly. */
  documentedSymbols?: ReadonlySet<string>;
}
/** Pluggable source of Docs Corpus documents. */
export interface CorpusProvider { id: string; load(ctx: DocsSyncContext): Promise<CorpusDocument[]>; }

/** Repo-relative file access used by every gate. */
export interface FsView {
  read(path: string): string;
  exists(path: string): boolean;
  /** Repo-relative POSIX paths matching any glob, sorted. */
  glob(patterns: readonly string[]): string[];
  write(path: string, text: string): void;
}
/** Result of an injected `exec`. */
export interface ExecResult { code: number; stdout: string; stderr: string; }

/** One Entry Point (or CSS subpath) from package.json#exports. */
export interface EntryPointInfo { key: string; specifier: string; types?: string; import?: string; }
/** Entry Points derived from package.json#exports, in package.json order. */
export interface EntryPoints { ts: readonly EntryPointInfo[]; css: readonly EntryPointInfo[]; }

/** One public export of an Entry Point. */
export interface PublicExport { specifier: string; name: string; kind: "value" | "type"; file: string; line?: number; }
/** Public API model over the built dist types. */
export interface ApiModel {
  /** Every public export, deduplicated by declaration (the root Entry Point is processed last). */
  exports(): Promise<readonly PublicExport[]>;
  /** Every public export of one Entry Point, not deduplicated against other Entry Points (re-exports included). */
  exportsOf(specifier: string): Promise<readonly PublicExport[]>;
  /**
   * String-literal values of `property` across the members of union `typeName` exported by `specifier`
   * (literal-union discriminants expand to each literal). Rejects with DocsConfigError when a member has
   * no string-literal discriminant.
   */
  unionLiterals(specifier: string, typeName: string, property: string): Promise<readonly string[]>;
}

/** Docs Baseline of known, accepted gaps. The tool only prunes it; additions are deliberate hand edits justified in the PR. */
export interface DocsBaseline { version: 1; "exports-documented": Record<string, string[]>; "ui-components": string[]; }

/** Structural view of a Known Model entry. */
export interface KnownModelLike {
  provider: string; id: string; lifecycle: "current" | "deprecated" | "retired";
  family?: string; replacement?: string; retiresOn?: string;
}
/** Known Models lookup used by the model-ids gate. */
export interface KnownModelsRegistry {
  patterns: readonly RegExp[];
  find(id: string): readonly KnownModelLike[];
  list(): readonly KnownModelLike[];
}

/** A document section that must list Entry Points. */
export interface EntryPointSite { file: string; heading: string; require: readonly ("ts" | "css")[]; }
/** A numeric prose claim checked against a derived value. */
export interface ClaimConfig {
  id: string;
  /** Global RegExp with exactly one numeric capture group. */
  pattern: RegExp;
  mode: "exact" | "atLeast";
  required: boolean;
  /** What the derived value counts, e.g. "TypeScript Entry Points in package.json#exports". */
  describe: string;
  value(ctx: DocsSyncContext): Promise<number>;
}
/** Where a coverage rule looks for its items. */
export interface CoverageTarget {
  file: string;
  /** Heading line, e.g. "### Chat Event". */
  section?: string;
  /** Restrict the search to the first line containing this text. */
  line?: string;
}
/** Every item of a code-derived list must appear in each target. */
export interface CoverageRule {
  id: string;
  /** Human noun for messages, e.g. "Chat Event". */
  label: string;
  /** quoted: item wrapped in ` " or '; token: item bounded by non-[\w-]. */
  match: "quoted" | "token";
  /** Check only the first and last item (e.g. --chart-0 … --chart-7). */
  range?: boolean;
  items(ctx: DocsSyncContext): Promise<readonly string[]>;
  targets: readonly CoverageTarget[];
}
/** A generated artifact that must match its committed or built output. */
export type GeneratorConfig =
  | { id: string; kind: "exec"; command: readonly string[]; file: string; fix: string }
  | { id: string; kind: "deterministic"; outDir: string; generate(ctx: DocsSyncContext): Promise<ReadonlyMap<string, string>> };

/** Complete Docs Drift Gate configuration. */
export interface DocsSyncConfig {
  corpus: readonly CorpusProvider[];
  baselinePath: string;
  modelIds: { exclude: readonly string[]; tablePath: string; registry(ctx: DocsSyncContext): Promise<KnownModelsRegistry> };
  entryPointSites: readonly EntryPointSite[];
  claims: readonly ClaimConfig[];
  /** Repo files outside the Docs Corpus whose text the claims gate also checks (site source, HTML, generator scripts); each must exist. */
  claimFiles: readonly string[];
  exports: { enforceTypes: boolean };
  coverage: readonly CoverageRule[];
  uiComponents: { specifier: string; componentsJson: string; skill: string };
  generators: readonly GeneratorConfig[];
  siteLive: { baseUrl: string; files: readonly string[]; retryDelayMs: number; generator: string };
}

/** Everything a gate may read; injected so gates stay pure and testable. */
export interface DocsSyncContext {
  repoRoot: string;
  now: Date;
  /** Whether this invocation explicitly enables live drift checks. */
  live: boolean;
  fs: FsView;
  packageJson: { name?: string; exports: Record<string, unknown> };
  config: DocsSyncConfig;
  corpus(): Promise<readonly CorpusDocument[]>;
  api(): Promise<ApiModel>;
  baseline(): DocsBaseline;
  /** Imports a built Entry Point module ("ai", "themes", "skills", "." …). */
  importDist(subpath: string): Promise<Record<string, unknown>>;
  /** Per-context memo (Programs, generated artifacts). */
  cache<T>(key: string, factory: () => T): T;
  fetch?: typeof fetch;
  exec?: (cmd: readonly string[]) => Promise<ExecResult>;
  sleep(ms: number): Promise<void>;
}

/** One Docs Drift Gate. */
export interface Gate { id: GateId; defaultOn: boolean; run(ctx: DocsSyncContext): Promise<DocsFinding[]>; }
/** Per-gate timing and counts. */
export interface GateStats { id: GateId; ms: number; errors: number; warnings: number; notices: number; }
/** Result of one docs:check run (also the `--json` output). */
export interface DocsCheckReport {
  version: 1;
  ok: boolean;
  startedAt: string;
  summary: { errors: number; warnings: number; notices: number };
  gates: GateStats[];
  /** Sorted by file, line, column, gate order, code, message. */
  findings: DocsFinding[];
  /** sha256 of sorted unique `gate|code|file|message` over errors and warnings. */
  fingerprint: string;
}

/** Parsed fence info string (Fence Directives). */
export interface FenceInfo {
  lang: string;
  checked: boolean;
  continue: boolean;
  noCheck?: string;
  problems: { code: "FENCE_NO_CHECK_REASON" | "FENCE_UNKNOWN_ATTR"; message: string }[];
}
/** One snippet's place inside a chain's virtual source. */
export interface SnippetSegment { snippet: Snippet; startLine: number; lineCount: number; }
/** Snippets joined into one virtual module. */
export interface SnippetChain {
  docPath: string;
  lang: "ts" | "tsx" | "js" | "jsx";
  /** Repo-relative virtual file name under .docs-check/. */
  fileName: string;
  segments: SnippetSegment[];
  source: string;
}
/** Shared TypeScript Program over snippet chains and Entry Point types. */
export interface DocsProgram {
  program: ts.Program;
  chains: readonly SnippetChain[];
  directiveFindings: readonly DocsFinding[];
  /** specifier → absolute .d.ts path. */
  entryTypes: ReadonlyMap<string, string>;
}

/** Options for the real repository context. */
export interface RepoContextOptions {
  now?: Date;
  /** Enable live drift checks. Defaults to false. */
  live?: boolean;
  config?: DocsSyncConfig;
  fetch?: typeof fetch;
  exec?: (cmd: readonly string[]) => Promise<ExecResult>;
  sleep?: (ms: number) => Promise<void>;
}
/** Options for an in-memory fixture context. */
export interface MemoryContextOptions {
  files: Record<string, string>;
  packageJson?: { name?: string; exports: Record<string, unknown> };
  config?: Partial<DocsSyncConfig>;
  now?: Date;
  /** Enable live drift checks. Defaults to false. */
  live?: boolean;
  /** Default process.cwd(): TS lib/@types/solid-js resolve from its node_modules. */
  repoRoot?: string;
  api?: ApiModel;
  imports?: Record<string, Record<string, unknown>>;
  fetch?: typeof fetch;
  exec?: (cmd: readonly string[]) => Promise<ExecResult>;
  sleep?: (ms: number) => Promise<void>;
}

/** Usage or configuration failure: the CLI exits 2. */
export declare class DocsConfigError extends Error {}
/** Every gate id in report order. */
export declare const GATE_IDS: readonly GateId[];
/** Default gate registry. */
export declare const GATES: readonly Gate[];
/** Default configuration for this repository. */
export declare const DOCS_SYNC_CONFIG: DocsSyncConfig;

/** Runs the selected gates (default: every `defaultOn` gate); throws DocsConfigError for unknown gate ids. */
export function runDocsCheck(ctx: DocsSyncContext, opts?: { gates?: readonly GateId[]; registry?: readonly Gate[] }): Promise<DocsCheckReport>;
/** Builds a sorted, fingerprinted report from gate stats and findings. */
export function createReport(gates: readonly GateStats[], findings: readonly DocsFinding[], startedAt: string): DocsCheckReport;
/** Context over the real repository; throws DocsConfigError when dist/ is missing. */
export function createRepoContext(repoRoot: string, opts?: RepoContextOptions): DocsSyncContext;
/** In-memory fixture context. */
export function createMemoryContext(opts: MemoryContextOptions): DocsSyncContext;
/** Sorted copy by file, line, column, gate order, code, message. */
export function sortFindings(findings: readonly DocsFinding[]): DocsFinding[];
/** Line-independent sha256 over errors and warnings. */
export function computeFingerprint(findings: readonly DocsFinding[]): string;
/** Human-readable report; type-only export notices are aggregated unless `verbose`. */
export function formatText(report: DocsCheckReport, opts?: { verbose?: boolean }): string;
/** GitHub Actions annotations for errors and warnings. */
export function formatGithub(report: DocsCheckReport): string;
/** Removes the baseline entries named by BASELINE_STALE findings. */
export function pruneBaseline(baseline: DocsBaseline, findings: readonly DocsFinding[]): { baseline: DocsBaseline; removed: string[] };
/** Anchored RegExp for a repo glob (`*`, `**`, `?`, `{a,b}`). */
export function globToRegExp(glob: string): RegExp;
/** True when `path` matches any glob. */
export function matchesAnyGlob(path: string, globs: readonly string[]): boolean;
/** Line scanner for fenced code blocks. */
export function scanFences(text: string): FenceBlock[];
/** Section from a heading line to the next heading of the same or higher level (fenced headings ignored). */
export function findSection(text: string, heading: string): { startLine: number; endLine: number; text: string } | undefined;
/** Lines a gate must skip (`docs-check-ignore <gate>: <reason>`) plus IGNORE_WITHOUT_REASON findings. */
export function collectIgnores(doc: Pick<CorpusDocument, "path" | "kind" | "text">, gate: GateId): { ignored: ReadonlySet<number>; findings: DocsFinding[] };
/** Entry Points derived only from package.json#exports. */
export function entryPointsFromExports(exports: Record<string, unknown>, packageName?: string): EntryPoints;
/** Element count of the array literal `name`; throws DocsConfigError on spreads or when missing. */
export function countArrayLiteral(text: string, fileName: string, name: string): number;
/** Markdown Docs Corpus provider. */
export function markdown(o: { id: string; globs: readonly string[]; snippets?: boolean; documents?: boolean; published?: Published }): CorpusProvider;
/** components.json Docs Corpus provider (each usage is a standalone tsx snippet). */
export function componentsJson(o: { path: string; published?: Published }): CorpusProvider;
/** Source-code Docs Corpus provider (no snippets, not documentation). */
export function source(o: { id: string; globs: readonly string[] }): CorpusProvider;
/** Generated API Reference Docs Corpus provider over the built declaration API Model (#83). */
export function generatedApiReference(o?: { id?: string; published?: Published }): CorpusProvider;
/** Parses a fence info string into Fence Directives. */
export function parseFenceInfo(info: string): FenceInfo;
/** Joins checked snippets into virtual modules. */
export function buildSnippetChains(docs: readonly CorpusDocument[]): { chains: SnippetChain[]; findings: DocsFinding[] };
/** Shared, lazily built TypeScript Program for the snippets and api-model gates. */
export function getDocsProgram(ctx: DocsSyncContext): Promise<DocsProgram>;
/** Public API model over the built dist types. */
export function createApiModel(ctx: DocsSyncContext): ApiModel;
