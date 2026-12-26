import type { ApiReferencePage } from "./api-reference.mjs";
export interface ApiProp {
  name: string;
  type: string;
  required: boolean;
  description: string;
  default?: string;
}
export type ApiJson = Record<string, { props: ApiProp[] }>;
export interface ComponentEntry {
  slug: string;
  name: string;
  export: string;
  category: "primitives" | "media" | "layout" | "chat" | "ai" | "system" | "eval" | "api";
  description: string;
  usage: string;
  propsInterface: string;
}
export interface DocPage {
  slug: string;
  title: string;
  summary: string;
  markdown: string;
}
export interface SkillDoc {
  name: string;
  description: string;
  content: string;
}
export declare const LLMS_SEPARATOR: string;
export function extractApi(entryFile: string): ApiJson;
export function siteRoutes(components: ComponentEntry[]): string[];
export function buildLlmsTxt(o: {
  baseUrl: string;
  docs: DocPage[];
  components: ComponentEntry[];
  skills: SkillDoc[];
  apiReference?: ApiReferencePage[];
}): string;
export function buildLlmsFull(o: {
  docs: DocPage[];
  components: ComponentEntry[];
  api: ApiJson;
  skills: SkillDoc[];
  apiReference?: ApiReferencePage[];
}): string;
export function renderComponentMarkdown(entry: ComponentEntry, api: ApiJson): string;
export function escapeTableCell(text: string): string;
export function codeCell(text: string): string;
export function routeCanonicalUrl(baseUrl: string, route: string): string;
export function buildCloudflareHeaders(): string;
export function buildRobotsTxt(baseUrl: string): string;
export function buildSitemapXml(baseUrl: string, routes: string[]): string;
export function rewriteRouteHtml(
  html: string,
  options?: { canonicalUrl?: string; noindex?: boolean; title?: string },
): string;
export function routeHtmlFile(route: string): string;
export function writeRouteHtmlFiles(options: {
  distDir: string;
  baseHtml: string;
  siteUrl: string;
  routes: string[];
  titleForRoute?: (route: string) => string;
  notFoundTitle?: string;
}): string[];
export function apiRoutes(pages: { slug: string; aliasOf?: string }[]): string[];
export function copyMarkdownTree(fromDir: string, toDir: string): string[];
