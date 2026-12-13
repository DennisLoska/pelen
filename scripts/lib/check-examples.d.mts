import type { ApiLocation, ApiModel } from "./api-model.mjs";
import type { CoverageFilter, Violation } from "./doc-rules.mjs";
export interface ExampleUnit {
  specifier: string;
  symbol: string;
  member?: string;
  exampleIndex: number;
  blockIndex: number;
  lang: "ts" | "tsx";
  code: string;
  fileName: string;
  /** Points at the block's first code line. */
  location: ApiLocation;
}
export interface VirtualModule { fileName: string; source: string }
export interface ExampleDiagnostic { fileName: string; line: number; column: number; code: number; message: string }
export function collectExamples(model: ApiModel, filter?: CoverageFilter): ExampleUnit[];
export function isAllowedExampleImport(specifier: string, packageName: string): boolean;
export function compileVirtualModules(
  files: readonly VirtualModule[],
  options: { packageRoot: string; paths?: Record<string, string[]> },
): ExampleDiagnostic[];
export function compileExamples(units: readonly ExampleUnit[], options: { packageRoot: string }): Violation[];
