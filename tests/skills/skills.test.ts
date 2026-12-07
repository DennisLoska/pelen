import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PELEN_SKILLS, getSkill, listSkills } from "../../src/skills/index.js";

const repoRoot = process.cwd();
const requiredFacts: Record<string, string[]> = {
  pelen: ["pelen/ai", "pelen/themes", "pelen/chat", "pelen/chat/server", "pelen/ui", "pelen/skills", '@import "pelen/themes/tailwind.css"', '@import "pelen/ui/tailwind.css"', "peerDependencies"],
  "pelen-themes": ["tokyo-night", "rose-pine", "light", "--chart-0", "THEME_INLINE_SCRIPT", "themes.css", "initTheme"],
  "pelen-ai": ["pelen(", "PelenError", "KerfError", "fileCooldownStore", "cooldowns.json", "kerf"],
  "pelen-chat": ["session", "status", "delta", "reasoning", "tool_call", "tool_result", "done", "aborted", "error", "x-pelen-chat", "createChatHandler", "createHonoChatRoute", "ChatSessionStore", "createAiSettingsHandler", "scriptedTransport", "maxToolSteps"],
  "pelen-ui": ["AppShell", "ChatLauncher", "ChatSidebar", "ChatPanel", "ChatComposer", "AiSettingsPanel", "createPelenChat", "Button", "IconButton", "Badge", "Card", "Input", "Textarea", "Label", "Field", "Select", "Switch", "Checkbox", "Tabs", "Dialog", "Sheet", "Popover", "DropdownMenu", "Tooltip", "Toast", "Alert", "EmptyState", "Skeleton", "Spinner", "Separator", "Table", "Kbd"],
};

describe("packaged skills", () => {
  it("lists skills in public order", () => {
    expect(listSkills().map((skill) => skill.name)).toEqual(["pelen", "pelen-themes", "pelen-ai", "pelen-chat", "pelen-ui"]);
  });

  it("keeps metadata, content, and packaged files in sync", () => {
    for (const skill of PELEN_SKILLS) {
      expect(skill.content).toMatch(new RegExp(`^---\\nname: ${skill.name}\\ndescription: `));
      expect(skill.description.startsWith("Use when")).toBe(true);
      expect(skill.description.length).toBeGreaterThanOrEqual(20);
      expect(skill.description.length).toBeLessThanOrEqual(1024);
      expect(skill.content).toMatch(/^# /m);
      expect(Buffer.byteLength(skill.content, "utf8")).toBeLessThan(12_000);
      expect(skill.path).toBe(`skills/${skill.name}/SKILL.md`);
      expect(skill.content).toBe(readFileSync(resolve(repoRoot, skill.path), "utf8"));
      expect(skill.content).not.toMatch(/from ["'](\.\.\/)+src\//);
      for (const fact of requiredFacts[skill.name] ?? []) expect(skill.content).toContain(fact);
    }
  });

  it("looks up a skill by name", () => {
    expect(getSkill("pelen-ui")?.name).toBe("pelen-ui");
    expect(getSkill("nope")).toBeUndefined();
  });

  it("omits content from listSkills metadata", () => {
    for (const meta of listSkills()) {
      expect("content" in meta).toBe(false);
      expect(meta.path).toBe(`skills/${meta.name}/SKILL.md`);
      expect(meta.description.startsWith("Use when")).toBe(true);
    }
  });

  it("enforces required section ordering across all skills", () => {
    const sections = [
      /^# /m,
      /^## When to use$/m,
      /^## Install$/m,
      /^## Core API$/m,
      /^## Composition rules$/m,
      /^## Anti-patterns$/m,
    ];
    for (const skill of PELEN_SKILLS) {
      let lastIndex = -1;
      for (const pattern of sections) {
        const match = pattern.exec(skill.content);
        expect(match, `${skill.name} missing ${pattern}`).not.toBeNull();
        expect(match!.index, `${skill.name} section out of order: ${pattern}`).toBeGreaterThan(lastIndex);
        lastIndex = match!.index;
      }
    }
  });

  it("validates skills via scripts/build-skills.mjs", () => {
    const script = resolve(repoRoot, "scripts/build-skills.mjs");
    const ok = spawnSync(process.execPath, [script, "--check"], { cwd: repoRoot, encoding: "utf8" });
    expect(ok.status).toBe(0);

    const bad = spawnSync(process.execPath, [script], { cwd: repoRoot, encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("usage:");
  });
});
