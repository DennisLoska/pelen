import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { PELEN_SKILLS, getSkill, listSkills } from "../../src/skills/index.js";
import { THEME_IDS } from "../../src/themes/index.js";

const repoRoot = process.cwd();
const requiredFacts: Record<string, string[]> = {
  pelen: [
    "@pelen/kit/ai",
    "@pelen/kit/themes",
    "@pelen/kit/chat",
    "@pelen/kit/chat/server",
    "@pelen/kit/system",
    "@pelen/kit/system/server",
    "@pelen/kit/eval",
    "@pelen/kit/eval/server",
    "@pelen/kit/rpc",
    "@pelen/kit/rpc/server",
    "@pelen/kit/ui",
    "@pelen/kit/skills",
    "@pelen/kit/testing",
    "14 Entry Points",
    "pelen-eval",
    "pelen-testing",
    '@import "@pelen/kit/themes/tailwind.css"',
    '@import "@pelen/kit/ui/tailwind.css"',
    "peerDependencies",
  ],
  "pelen-themes": [
    ...THEME_IDS,
    "--chart-0",
    "--syn-",
    "THEME_INLINE_SCRIPT",
    "themes.css",
    "initTheme",
  ],
  "pelen-ai": [
    "pelen(",
    "PelenError",
    "fileCooldownStore",
    "cooldowns.json",
    "defineTool",
    "defineAgent",
    "UsageLedger",
    "BudgetPolicy",
  ],
  "pelen-chat": [
    "session",
    "status",
    "delta",
    "reasoning",
    "tool_call",
    "tool_result",
    "`media`",
    "MediaPart",
    "done",
    "aborted",
    "error",
    "x-pelen-chat",
    "createChatEngine",
    "createChatHandler",
    "createChatSessionsHandler",
    "createHonoChatRoute",
    "ChatSessionStore",
    "createAiSettingsService",
    "createAiSettingsHandler",
    "scriptedTransport",
    "maxToolSteps",
    "tokenizeCode",
  ],
  "pelen-ui": [
    "AppShell",
    "ChatLauncher",
    "ChatSidebar",
    "ChatPanel",
    "ChatComposer",
    "ChatActivityIndicator",
    "createVoiceRecorder",
    "AiSettingsPanel",
    "createPelenChat",
    "ICON_CATALOG",
    "CodeBlock",
    "DataTable",
    "SequenceCard",
    "CpuCard",
    "Button",
    "IconButton",
    "Badge",
    "Card",
    "Input",
    "Textarea",
    "Label",
    "Field",
    "Select",
    "Switch",
    "Checkbox",
    "Tabs",
    "Dialog",
    "Sheet",
    "Popover",
    "DropdownMenu",
    "Tooltip",
    "Toast",
    "Alert",
    "EmptyState",
    "Skeleton",
    "Spinner",
    "Separator",
    "Table",
    "Kbd",
    "MetricCard",
    "ProgressBar",
    "BarChart",
    "VideoPlayer",
    "DiffView",
    "CompareBar",
    "EvalLab",
    "createEvalLab",
  ],
  "pelen-eval": [
    "@pelen/kit/eval",
    "@pelen/kit/eval/server",
    "EvalStore",
    "EvalTarget",
    "EvalIngestionAdapter",
    "createEvalEngine",
    "createEvalHandler",
    "createDefaultScorerRegistry",
    "createEvalCopilotAgent",
    "EvalLab",
    "hardFail",
    "untrusted_",
    "judge_panel",
  ],
  "pelen-testing": [
    "@pelen/kit/testing",
    "createTestRouter",
    "scriptedProvider",
    "reply.",
    "fail.",
    "streamCut",
    "testClock",
    "expectRoutes",
    "PelenScriptError",
    "runChatTurn",
    "scriptedJudge",
    "verify()",
  ],
};

const REQUIRED_GLOSSARY_TERMS = [
  "Theme Group",
  "Syntax Token",
  "Media Part",
  "AI Settings Client",
  "Usage Ledger",
  "Budget Policy",
  "Provider Rate Limits",
  "Defined Tool",
  "Agent Definition",
  "Guardrail",
  "System Probe",
  "System Snapshot",
  "Sequence Card",
  "RPC Router",
  "Eval Dataset",
  "Eval Case",
  "Eval Artifact",
  "Eval Target",
  "Eval Ingestion Adapter",
  "Eval Scorer",
  "Hard Fail",
  "Judge Panel",
  "Eval Run",
  "Eval Baseline",
  "Human Review",
  "Judge-Human Concordance",
  "Eval Store",
  "Eval Copilot",
  "Eval Protocol",
  "Eval Event",
  "Eval Client",
  "Eval Engine",
  "Eval Handler",
  "Eval Lab",
  "Clock",
  "Testing Kit",
  "Test Clock",
  "Scripted Provider",
  "Scripted Model",
  "Script Outcome",
  "Stream Cut",
  "Attempt Trace",
  "Attempt Recorder",
  "Test Router",
  "Route Matcher",
] as const;

describe("packaged skills", () => {
  it("lists skills in public order", () => {
    expect(listSkills().map((skill) => skill.name)).toEqual([
      "pelen",
      "pelen-themes",
      "pelen-ai",
      "pelen-chat",
      "pelen-ui",
      "pelen-eval",
      "pelen-testing",
    ]);
  });

  it("keeps metadata, content, and packaged files in sync", () => {
    for (const skill of PELEN_SKILLS) {
      expect(skill.content).toMatch(new RegExp(`^---\\nname: ${skill.name}\\ndescription: `));
      expect(skill.description.startsWith("Use when")).toBe(true);
      expect(skill.description.length).toBeGreaterThanOrEqual(20);
      expect(skill.description.length).toBeLessThanOrEqual(1024);
      expect(skill.content).toMatch(/^# /m);
      expect(Buffer.byteLength(skill.content, "utf8")).toBeLessThan(12_000);
      expect(Buffer.byteLength(skill.content, "utf8")).toBeLessThan(12 * 1024);
      expect(skill.path).toBe(`skills/${skill.name}/SKILL.md`);
      expect(skill.content).toBe(readFileSync(resolve(repoRoot, skill.path), "utf8"));
      expect(skill.content).not.toMatch(/from ["'](\.\.\/)+src\//);
      expect(skill.content).not.toContain("../src/");
      expect(skill.content).not.toMatch(new RegExp(String.fromCharCode(107, 101, 114, 102), "i"));
      for (const fact of requiredFacts[skill.name] ?? []) {
        expect(skill.content, `${skill.name} missing ${fact}`).toContain(fact);
      }
      if (skill.name === "pelen" || skill.name === "pelen-themes") {
        expect(skill.content, `${skill.name} should document 18 themes`).toMatch(/\b18\b/);
        expect(skill.content, `${skill.name} has stale 13 theme count`).not.toMatch(/\b13\s+(?:built-in|core)\b/i);
      }
      if (skill.name === "pelen-ai") {
        expect(skill.content, `${skill.name} should document guardrails`).toMatch(/guardrail/i);
      }
    }
  });

  it("keeps dist/skills/index.js synchronized with skills/*/SKILL.md on disk", async () => {
    const distSkills = await import("../../dist/skills/index.js");
    expect(distSkills.PELEN_SKILLS.map((skill) => skill.name)).toEqual([
      "pelen",
      "pelen-themes",
      "pelen-ai",
      "pelen-chat",
      "pelen-ui",
      "pelen-eval",
      "pelen-testing",
    ]);
    for (const skill of distSkills.PELEN_SKILLS) {
      const diskContent = readFileSync(resolve(repoRoot, skill.path), "utf8");
      expect(Buffer.byteLength(diskContent, "utf8"), skill.path).toBeLessThan(12 * 1024);
      expect(diskContent, skill.path).not.toMatch(
        new RegExp(`\\b${String.fromCharCode(107, 101, 114, 102)}\\b`, "i"),
      );
      expect(diskContent, skill.path).not.toContain("../src/");
      expect(skill.content, `${skill.path} out of sync with dist/skills`).toBe(diskContent);
    }
  });

  it("keeps GLOSSARY.md synchronized with all 18 themes and canonical domain terms", () => {
    const glossary = readFileSync(resolve(repoRoot, "GLOSSARY.md"), "utf8");
    for (const term of REQUIRED_GLOSSARY_TERMS) {
      expect(glossary, `GLOSSARY.md missing heading "### ${term}"`).toMatch(
        new RegExp(`^### ${term}$`, "m"),
      );
    }
    for (const themeId of THEME_IDS) {
      expect(glossary, `GLOSSARY.md missing theme "${themeId}"`).toContain(`\`${themeId}\``);
    }
    expect(glossary, "GLOSSARY.md has stale 13 built-in count").not.toMatch(/\b13\s+built-in\b/i);

    const usageLedgerSection = glossary.slice(
      glossary.indexOf("### Usage Ledger"),
      glossary.indexOf("### Budget Policy"),
    );
    expect(usageLedgerSection).toContain("`UsageRecord`");
    expect(usageLedgerSection).not.toMatch(/recording[^.]*Provider Rate Limits/);

    const agentDefSection = glossary.slice(
      glossary.indexOf("### Agent Definition"),
      glossary.indexOf("### Sequence Card"),
    );
    expect(agentDefSection).toContain("`AgentDefinition`");

    const rpcRouterSection = glossary.slice(
      glossary.indexOf("### RPC Router"),
      glossary.indexOf("### RPC Fetch Handler"),
    );
    expect(rpcRouterSection).toContain("`PelenRouter`");
  });

  it("defines the Testing Kit vocabulary inside its glossary entries", () => {
    const glossary = readFileSync(resolve(repoRoot, "GLOSSARY.md"), "utf8");
    const section = (heading: string): string => {
      const start = glossary.indexOf(`### ${heading}\n`);
      expect(start, `GLOSSARY.md missing "### ${heading}"`).toBeGreaterThanOrEqual(0);
      const next = glossary.indexOf("\n### ", start + 4);
      return glossary.slice(start, next === -1 ? undefined : next);
    };
    expect(section("Attempt Trace")).toContain("Call Trace");
    expect(section("Scripted Provider")).toMatch(/Script violation/);
    expect(section("Scripted Transport")).toContain("Scripted Provider");
    expect(section("Clock")).toContain("RouterConfig.clock");
  });

  it("documents exact protocol event shapes and UI prop requirements in prose", () => {
    const chatSkill = readFileSync(resolve(repoRoot, "skills/pelen-chat/SKILL.md"), "utf8");
    expect(chatSkill).toContain('{ type: "tool_call", id, name, args, activityLabel? }');
    expect(chatSkill).toContain('{ type: "media", media: MediaPart }');
    expect(chatSkill).not.toContain('{ type: "media", media: MediaPart[] }');

    const uiSkill = readFileSync(resolve(repoRoot, "skills/pelen-ui/SKILL.md"), "utf8");
    expect(uiSkill).toContain("`IconButton` (requires `label`");
    expect(uiSkill).toContain("ComposerVoice");

    const evalSkill = readFileSync(resolve(repoRoot, "skills/pelen-eval/SKILL.md"), "utf8");
    expect(evalSkill).toContain("<untrusted_input>");
    expect(evalSkill).toContain("<untrusted_output>");
    expect(evalSkill).toContain("<untrusted_expected>");
    expect(evalSkill).not.toContain("<untrusted_artifact>");
  });

  it("typechecks every fenced ts/tsx snippet across all skills against built public types", () => {
    const pkgJson = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8")) as {
      exports: Record<string, string | { types?: string }>;
    };
    const paths: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(pkgJson.exports)) {
      if (typeof value === "object" && value.types) {
        const specifier = key === "." ? "@pelen/kit" : `@pelen/kit/${key.slice(2)}`;
        paths[specifier] = [resolve(repoRoot, value.types)];
      }
    }

    const virtualFiles = new Map<string, string>();
    const roots: string[] = [];

    for (const skill of PELEN_SKILLS) {
      const md = readFileSync(resolve(repoRoot, skill.path), "utf8");
      const byLang = new Map<"ts" | "tsx", { imports: string[]; bodies: string[] }>();
      const fenceRe = /```(ts|tsx)\n([\s\S]*?)```/g;
      for (const match of md.matchAll(fenceRe)) {
        const lang = match[1] as "ts" | "tsx";
        const raw = match[2] ?? "";
        const entry = byLang.get(lang) ?? { imports: [], bodies: [] };
        const snippetSf = ts.createSourceFile(
          `snippet.${lang}`,
          raw,
          ts.ScriptTarget.ES2023,
          true,
          lang === "tsx" ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
        );
        for (const stmt of snippetSf.statements) {
          const text = raw.slice(stmt.getStart(snippetSf), stmt.getEnd());
          if (ts.isImportDeclaration(stmt)) {
            entry.imports.push(text);
          } else {
            entry.bodies.push(text);
          }
        }
        byLang.set(lang, entry);
      }

      for (const [lang, { imports, bodies }] of byLang) {
        const fileName = resolve(repoRoot, `__skill_check_${skill.name}.${lang}`);
        const source = [...imports, "", ...bodies, "", "export {};"].join("\n");
        virtualFiles.set(fileName, source);
        roots.push(fileName);
      }
    }

    expect(roots.length).toBeGreaterThan(0);

    const compilerOptions: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
      types: ["node"],
      jsx: ts.JsxEmit.Preserve,
      jsxImportSource: "solid-js",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      paths,
    };

    const host = ts.createCompilerHost(compilerOptions);
    const origGetSourceFile = host.getSourceFile.bind(host);
    const origFileExists = host.fileExists.bind(host);
    const origReadFile = host.readFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, onError) => {
      const content = virtualFiles.get(resolve(fileName));
      if (content !== undefined) {
        return ts.createSourceFile(fileName, content, languageVersion, true);
      }
      return origGetSourceFile(fileName, languageVersion, onError);
    };
    host.fileExists = (fileName) => virtualFiles.has(resolve(fileName)) || origFileExists(fileName);
    host.readFile = (fileName) => virtualFiles.get(resolve(fileName)) ?? origReadFile(fileName);

    const program = ts.createProgram(roots, compilerOptions, host);
    const diagnostics: ts.Diagnostic[] = [
      ...program.getOptionsDiagnostics(),
      ...program.getGlobalDiagnostics(),
    ];
    for (const root of roots) {
      const sf = program.getSourceFile(root);
      expect(sf, root).toBeDefined();
      diagnostics.push(...ts.getPreEmitDiagnostics(program, sf!));
    }

    const errors = diagnostics.map((diag) => {
      const msg = ts.flattenDiagnosticMessageText(diag.messageText, " ");
      const fileLabel = diag.file ? diag.file.fileName : "<global>";
      const loc =
        diag.file && diag.start !== undefined
          ? `:${diag.file.getLineAndCharacterOfPosition(diag.start).line + 1}`
          : "";
      return `${fileLabel}${loc} TS${diag.code}: ${msg}`;
    });

    expect(errors).toEqual([]);
  }, 30_000);

  it("looks up a skill by name", () => {
    expect(getSkill("pelen-ui")?.name).toBe("pelen-ui");
    expect(getSkill("pelen-eval")?.name).toBe("pelen-eval");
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
