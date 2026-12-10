import { SKILL_SOURCES } from "./data.js";

export type SkillName =
  | "pelen"
  | "pelen-themes"
  | "pelen-ai"
  | "pelen-chat"
  | "pelen-ui"
  | "pelen-eval"
  | "pelen-testing";

export interface PelenSkill {
  name: SkillName;
  description: string;
  path: `skills/${SkillName}/SKILL.md`;
  content: string;
}

export const PELEN_SKILLS: readonly PelenSkill[] =
  SKILL_SOURCES as unknown as readonly PelenSkill[];

export function listSkills(): readonly Omit<PelenSkill, "content">[] {
  return PELEN_SKILLS.map(({ name, description, path }) => ({ name, description, path }));
}

export function getSkill(name: string): PelenSkill | undefined {
  return PELEN_SKILLS.find((skill) => skill.name === name);
}
