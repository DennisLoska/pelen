import type { ComponentEntry, DocPage, SkillDoc } from "./lib/site-docs.d.mts";
export declare const DEFAULT_SITE_URL: string;
export function readDocs(): DocPage[];
export function readComponents(): ComponentEntry[];
export function readSkills(): Promise<SkillDoc[]>;
export function generateSiteArtifacts(options?: {
  baseUrl?: string;
  loadSkills?: () => Promise<readonly { name: string; description: string; content: string }[]>;
}): Promise<Map<string, string>>;
export function main(): Promise<void>;
