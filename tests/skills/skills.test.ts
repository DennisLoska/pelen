import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { PELEN_SKILLS, getSkill, listSkills } from "../../src/skills/index.js";

const repoRoot = process.cwd();
const requiredFacts: Record<string, string[]> = {
  pelen: ["pelen/ai", "pelen/themes", "pelen/chat", "pelen/chat/server", "pelen/ui", "pelen/skills", '@import "pelen/themes/tailwind.css"', '@import "pelen/ui/tailwind.css"', "peerDependencies"],
  "pelen-themes": ["tokyo-night", "rose-pine", "light", "catppuccin", "nord", "flexoki-light", "--chart-0", "THEME_INLINE_SCRIPT", "themes.css", "initTheme"],
  "pelen-ai": ["pelen(", "PelenError", "fileCooldownStore", "cooldowns.json"],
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
      expect(skill.content).not.toMatch(new RegExp(String.fromCharCode(107, 101, 114, 102), "i"));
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

  it("rejects malformed YAML frontmatter and unquotes valid quoted scalars", async () => {
    const scriptUrl = pathToFileURL(resolve(repoRoot, "scripts/build-skills.mjs")).href;
    const { parseAndValidateSkill } = (await import(scriptUrl)) as {
      parseAndValidateSkill: (expectedName: string, relPath: string, content: string) => {
        name: string;
        description: string;
        path: string;
        content: string;
      };
    };

    const body = "\n# pelen\n\nBody content.\n";
    const validDesc = "Use when testing valid YAML frontmatter parsing for pelen skills.";

    const dq = parseAndValidateSkill(
      "pelen",
      "skills/pelen/SKILL.md",
      `---\nname: "pelen"\ndescription: "Use when testing \\"quoted\\" values: ok # safe"\n---${body}`,
    );
    expect(dq.name).toBe("pelen");
    expect(dq.description).toBe('Use when testing "quoted" values: ok # safe');

    const sq = parseAndValidateSkill(
      "pelen",
      "skills/pelen/SKILL.md",
      `---\nname: 'pelen'\ndescription: 'Use when testing single''s quotes: ok # safe'\n---${body}`,
    );
    expect(sq.name).toBe("pelen");
    expect(sq.description).toBe("Use when testing single's quotes: ok # safe");

    const unicodeOk = parseAndValidateSkill(
      "pelen",
      "skills/pelen/SKILL.md",
      `---\nname: pelen\ndescription: Use when styling Rosé Pine — themes with emoji 🎨 safely.\n---${body}`,
    );
    expect(unicodeOk.description).toBe("Use when styling Rosé Pine — themes with emoji 🎨 safely.");

    const invalidCases: Array<[string, string]> = [
      ["CRLF line endings", `---\r\nname: pelen\r\ndescription: ${validDesc}\r\n---\r\n# pelen\r\n`],
      ["missing opening delimiter", `name: pelen\ndescription: ${validDesc}\n---${body}`],
      ["missing closing delimiter", `---\nname: pelen\ndescription: ${validDesc}${body}`],
      ["unexpected key", `---\nname: pelen\ndescription: ${validDesc}\nextra: nope\n---${body}`],
      ["duplicate key", `---\nname: pelen\nname: pelen\ndescription: ${validDesc}\n---${body}`],
      ["empty line in frontmatter", `---\nname: pelen\n\ndescription: ${validDesc}\n---${body}`],
      ["indented key", `---\n  name: pelen\ndescription: ${validDesc}\n---${body}`],
      ["missing space after colon", `---\nname:pelen\ndescription: ${validDesc}\n---${body}`],
      ["unclosed double quote", `---\nname: pelen\ndescription: "Use when testing unclosed double quotes\n---${body}`],
      ["unclosed single quote", `---\nname: pelen\ndescription: 'Use when testing unclosed single quotes\n---${body}`],
      ["trailing text after quote", `---\nname: pelen\ndescription: "${validDesc}" trailing\n---${body}`],
      ["block scalar pipe", `---\nname: pelen\ndescription: |\n  ${validDesc}\n---${body}`],
      ["block scalar folded", `---\nname: pelen\ndescription: >\n  ${validDesc}\n---${body}`],
      ["flow sequence", `---\nname: pelen\ndescription: [Use when testing flow sequence]\n---${body}`],
      ["flow mapping", `---\nname: pelen\ndescription: {Use when: testing flow mapping}\n---${body}`],
      ["unquoted colon-space", `---\nname: pelen\ndescription: Use when testing: unquoted colon-space\n---${body}`],
      ["unquoted hash comment", `---\nname: pelen\ndescription: Use when testing # unquoted comment\n---${body}`],
      ["control character in value", `---\nname: pelen\ndescription: Use when testing\u0007bell control char\n---${body}`],
      ["tab character in frontmatter", `---\nname:\tpelen\ndescription: ${validDesc}\n---${body}`],
      ["C1 control character U+0080", `---\nname: pelen\ndescription: Use when testing\u0080C1 control char\n---${body}`],
      ["C1 NEL character U+0085", `---\nname: pelen\ndescription: Use when testing\u0085NEL control char\n---${body}`],
      ["C1 control character U+009F", `---\nname: pelen\ndescription: Use when testing\u009FC1 upper bound\n---${body}`],
      ["noncharacter U+FFFE", `---\nname: pelen\ndescription: Use when testing\uFFFEbom-reversed nonchar\n---${body}`],
      ["noncharacter U+FFFF", `---\nname: pelen\ndescription: Use when testing\uFFFFnoncharacter\n---${body}`],
      ["lone high surrogate U+D800", `---\nname: pelen\ndescription: Use when testing\uD800lone surrogate\n---${body}`],
      ["lone low surrogate U+DC00", `---\nname: pelen\ndescription: Use when testing\uDC00lone low surrogate\n---${body}`],
      ["escaped C1 control U+0080", `---\nname: pelen\ndescription: "Use when testing \\u0080 escaped C1"\n---${body}`],
      ["escaped surrogate pair", `---\nname: pelen\ndescription: "Use when testing \\uD83D\\uDE00 surrogate escape"\n---${body}`],
    ];

    for (const [label, content] of invalidCases) {
      expect(() => parseAndValidateSkill("pelen", "skills/pelen/SKILL.md", content), label).toThrow();
    }
  });
});
