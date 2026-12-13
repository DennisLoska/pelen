/**
 * Packaged Agent Skills that teach coding agents how to install and compose `@pelen/kit`.
 *
 * @packageDocumentation
 */

import { SKILL_SOURCES } from "./data.js";

/** Name of a packaged Agent Skill. */
export type SkillName =
  | "pelen"
  | "pelen-themes"
  | "pelen-ai"
  | "pelen-chat"
  | "pelen-ui"
  | "pelen-eval"
  | "pelen-testing";

/** One packaged Agent Skill with its Markdown source. */
export interface PelenSkill {
  /** Skill name, matching the `name` in the SKILL.md front matter. */
  name: SkillName;
  /** When an agent should load the skill, from the SKILL.md front matter. */
  description: string;
  /** Package-relative path of the skill's SKILL.md file. */
  path: `skills/${SkillName}/SKILL.md`;
  /** Full SKILL.md Markdown, including front matter. */
  content: string;
}

/** Every packaged Agent Skill, including its Markdown `content`. */
export const PELEN_SKILLS: readonly PelenSkill[] =
  SKILL_SOURCES as unknown as readonly PelenSkill[];

/**
 * Lists the packaged Agent Skills without their Markdown content.
 *
 * @returns Name, description and path of every Agent Skill, in {@link PELEN_SKILLS} order.
 * @example
 * ```ts
 * import { listSkills } from "@pelen/kit/skills";
 *
 * for (const skill of listSkills()) {
 *   console.log(`${skill.name}: ${skill.description}`);
 * }
 * ```
 */
export function listSkills(): readonly Omit<PelenSkill, "content">[] {
  return PELEN_SKILLS.map(({ name, description, path }) => ({ name, description, path }));
}

/**
 * Looks up one packaged Agent Skill by name.
 *
 * @param name - Skill name, for example `"pelen-ui"`.
 * @returns The skill with its Markdown `content`, or `undefined` for an unknown name.
 * @example
 * ```ts
 * import { getSkill } from "@pelen/kit/skills";
 *
 * const ui = getSkill("pelen-ui");
 * console.log(ui?.content.length ?? 0);
 * ```
 */
export function getSkill(name: string): PelenSkill | undefined {
  return PELEN_SKILLS.find((skill) => skill.name === name);
}
