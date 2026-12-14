import type { ApiModel } from "./api-model.mjs";
export interface ApiReferencePage {
  slug: string;
  specifier: string;
  /** Plain specifier, used as link text. */
  title: string;
  summary: string;
  /** `""` for alias entries (no own page). */
  markdown: string;
  aliasOf?: string;
}
export type ApiReferenceIndexEntry = Omit<ApiReferencePage, "markdown">;
export function apiReferencePages(model: ApiModel): ApiReferencePage[];
export function renderApiReferenceMarkdown(model: ApiModel, slug: string): string;
export function renderApiIndexMarkdown(model: ApiModel): string;
export function isBlockProse(text: string): boolean;
export function markdownLines(markdown: string): { line: string; inFence: boolean }[];
export function markdownHeadings(
  markdown: string,
): { depth: number; text: string; startLine: number; endLine: number; topLevel: boolean }[];
