import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  collectTemplateFiles,
  findRangeDrifts,
  findTemplateProblems,
  renderTemplateModule,
} from "../../scripts/build-template.mjs";
import { TEMPLATE_FILES } from "../../src/cli/template.js";

const root = resolve(import.meta.dirname, "../..");
const read = (p: string) => JSON.parse(readFileSync(resolve(root, p), "utf8"));

describe("Starter App template", () => {
  it("build-template --check passes", () => {
    expect(() => execFileSync(process.execPath, ["scripts/build-template.mjs", "--check"], { cwd: root, stdio: "pipe" })).not.toThrow();
  });

  it("copies dependency ranges from the root (and demo for Hono) package.json", () => {
    const tpl = read("templates/app/package.json");
    const rootPkg = read("package.json");
    const demo = read("demo/package.json");
    for (const [name, range] of Object.entries({ ...tpl.dependencies, ...tpl.devDependencies })) {
      if (name === "@pelen/kit" || name === "@hono/node-server") continue;
      const expected = rootPkg.devDependencies[name] ?? rootPkg.dependencies[name] ?? demo.dependencies[name] ?? demo.devDependencies[name];
      expect(range, name).toBe(expected);
    }
    expect(tpl.dependencies["@pelen/kit"]).toBe("__KIT_SPEC__");
    expect(tpl.scripts).toBe("__RUNTIME_SCRIPTS__");
  });

  it("embeds the exact template file tree", () => {
    expect(TEMPLATE_FILES.map((f) => f.path)).toEqual([
      ".env.example", "README.md", "_gitignore", "index.html", "package.json",
      "server/app.ts", "server/dev-env.ts", "server/dev.ts", "server/main.ts", "server/router.ts",
      "src/app.tsx", "src/components/AiSettingsSection.tsx", "src/lib/chat-sessions.ts", "src/lib/router.ts",
      "src/main.tsx", "src/styles.css", "src/views/ChatView.tsx", "src/views/HomeView.tsx", "src/views/SettingsView.tsx",
      "tests/smoke.ts", "tsconfig.json", "vite.config.ts",
    ]);
    for (const f of TEMPLATE_FILES) expect(f.content).toBe(readFileSync(resolve(root, "templates/app", f.path), "utf8"));
  });

  it("wires Basho-style pages, chat attachments, collapsible history, and the AI settings recipe", () => {
    const file = (path: string) => TEMPLATE_FILES.find((f) => f.path === path)?.content ?? "";
    const serverApp = file("server/app.ts");
    const app = file("src/app.tsx");
    const homeView = file("src/views/HomeView.tsx");
    const chatView = file("src/views/ChatView.tsx");
    const settingsView = file("src/views/SettingsView.tsx");
    const aiSettings = file("src/components/AiSettingsSection.tsx");

    expect(serverApp).toContain("memoryAttachmentStore");
    expect(serverApp).toContain("attachments:");
    expect(serverApp).toContain("settings: aiSettingsFeature()");

    expect(app).toContain('href: "/"');
    expect(app).toContain('href: "/chat"');
    expect(app).toContain('href: "/settings"');
    expect(app).toContain("uploads: true");
    expect(app).toContain("ThemeSwitcher");
    expect(app).toContain("Toaster");

    expect(homeView).not.toContain('class="px-0"');

    expect(chatView).toContain("ChatSessionList");
    expect(chatView).toContain("collapsible");
    expect(chatView).not.toContain("PageHeader");
    expect(chatView).not.toMatch(/<ChatPanel[^>]*\b(?:title|header)=/);

    expect(settingsView).toContain("AiSettingsSection");
    for (const block of ["AiSettingsProvider", "AiSettingsAlert", "CapabilityLabel", "ActiveRoute", "ModelPicker", "FallbackLadderEditor", "ProviderStatusList", "ModelManager"]) {
      expect(aiSettings).toContain(`<${block}`);
    }
  });

  it("disables CORS in the source and embedded Vite server configuration", () => {
    const source = readFileSync(resolve(root, "templates/app/vite.config.ts"), "utf8");
    const embedded = TEMPLATE_FILES.find((f) => f.path === "vite.config.ts")!.content;
    expect(embedded).toBe(source);
    for (const [label, config] of [
      ["templates/app/vite.config.ts", source],
      ["embedded vite.config.ts", embedded],
    ] as const) {
      expect(config, label).toMatch(/server:\s*\{[^}]*\bcors:\s*false\b/);
      expect(config, label).toMatch(/server:\s*\{[^}]*\bhost:\s*"127\.0\.0\.1"/);
    }
  });

  it("keeps Bun's idle timeout above the default chat SSE heartbeat", () => {
    const main = TEMPLATE_FILES.find((f) => f.path === "server/main.ts")!.content;
    const seconds = main.match(/Bun\.serve\(\{[^}]*idleTimeout:\s*(\d+)/)?.[1];
    expect(Number(seconds)).toBeGreaterThan(15);
  });

  it("never embeds secrets or VITE_ keys", () => {
    for (const f of TEMPLATE_FILES) {
      expect(f.content, f.path).not.toMatch(/\bsk-[A-Za-z0-9-]{8,}/);
      expect(f.content, f.path).not.toMatch(/VITE_[A-Z_]*KEY/);
      expect(f.content, f.path).not.toMatch(/\bdefine\s*:/);
    }
  });
});

describe("build-template validation", () => {
  const tmpDirs: string[] = [];
  const validPkg = { scripts: "__RUNTIME_SCRIPTS__", dependencies: { "@pelen/kit": "__KIT_SPEC__" } };

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      if (dir.startsWith(tmpdir())) rmSync(dir, { recursive: true, force: true });
    }
  });

  /** Creates a temp template dir holding `files` (relative POSIX path -> content). */
  const makeTemplate = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "pelen-template-"));
    tmpDirs.push(dir);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content, "utf8");
    }
    return dir;
  };

  it("collects sorted POSIX paths and allows .env.example", () => {
    const dir = makeTemplate({ "src/b.ts": "b\n", ".env.example": "A=\n", "a.md": "a\n" });
    expect(collectTemplateFiles(dir)).toEqual([
      { path: ".env.example", content: "A=\n" },
      { path: "a.md", content: "a\n" },
      { path: "src/b.ts", content: "b\n" },
    ]);
  });

  it.each([".env", ".env.local", ".env.production", "nested/.env", "nested/.env.development.local"])(
    "rejects the secret env file %s",
    (path) => {
      const dir = makeTemplate({ "ok.ts": "ok\n", [path]: "ANTHROPIC_API_KEY=x\n" });
      expect(() => collectTemplateFiles(dir)).toThrow(/env file.*\.env\.example/);
    },
  );

  it.each(["node_modules/pkg/index.js", "dist/index.html", ".vite/deps/x.js", "coverage/lcov.info", ".git/HEAD", "nested/node_modules/a.js"])(
    "rejects dependency and build output %s",
    (path) => {
      const dir = makeTemplate({ "ok.ts": "ok\n", [path]: "x\n" });
      expect(() => collectTemplateFiles(dir)).toThrow(/dependencies, build output or VCS data/);
    },
  );

  it("rejects CR line endings", () => {
    const dir = makeTemplate({ "a.ts": "a\r\nb\n" });
    expect(() => collectTemplateFiles(dir)).toThrow("templates/app/a.ts: must use LF line endings");
  });

  it("rejects binary (NUL) files", () => {
    const dir = makeTemplate({ "a.png": "PNG\u0000data" });
    expect(() => collectTemplateFiles(dir)).toThrow("templates/app/a.png: binary files are not allowed");
  });

  it("rejects non-regular files", () => {
    const dir = makeTemplate({ "a.ts": "a\n" });
    symlinkSync(join(dir, "a.ts"), join(dir, "link.ts"));
    expect(() => collectTemplateFiles(dir)).toThrow("templates/app/link.ts: only regular files are allowed");
  });

  it("accepts a valid template and words that merely contain sk-", () => {
    const files = [{ path: "a.ts", content: "const disk-telemetry-probe = 1; // task-runner-abcdefgh\n" }];
    expect(findTemplateProblems(validPkg, files)).toEqual([]);
  });

  it.each([
    ["an API key", 'const key = "sk-ant-abcdefghijk";'],
    ["a VITE_-prefixed key", "VITE_ANTHROPIC_API_KEY=x"],
    ["a Vite `define`", "export default { define: { X: 1 } };"],
  ])("flags forbidden content: %s", (why, content) => {
    expect(findTemplateProblems(validPkg, [{ path: "x.ts", content }])).toEqual([
      expect.stringMatching(new RegExp(`^x\\.ts: contains ${why.replace(/[`.*+?^${}()|[\]\\]/g, "\\$&")}`)),
    ]);
  });

  it("flags missing placeholders", () => {
    expect(findTemplateProblems({ scripts: { dev: "vite" }, dependencies: { "@pelen/kit": "^1.0.0" } }, [])).toEqual([
      'package.json: dependencies["@pelen/kit"] must be "__KIT_SPEC__"',
      'package.json: scripts must be "__RUNTIME_SCRIPTS__"',
    ]);
    expect(findTemplateProblems({}, [])).toHaveLength(2);
  });

  it("reports range drift, ignores @pelen/kit and throws on an unknown dependency", () => {
    const rootPkg = { devDependencies: { vite: "^8.0.0" }, dependencies: { openai: "^6.0.0" } };
    const demoPkg = { dependencies: { hono: "^4.0.0" } };
    const ok = { dependencies: { "@pelen/kit": "__KIT_SPEC__", hono: "^4.0.0", openai: "^6.0.0" }, devDependencies: { vite: "^8.0.0" } };
    expect(findRangeDrifts(ok, rootPkg, demoPkg)).toEqual([]);
    const drifted = { dependencies: { hono: "^3.0.0" }, devDependencies: { vite: "^7.0.0", "@hono/node-server": "^0.1.0" } };
    expect(findRangeDrifts(drifted, rootPkg, demoPkg)).toEqual([
      "hono: template ^3.0.0 != expected ^4.0.0",
      "vite: template ^7.0.0 != expected ^8.0.0",
      expect.stringMatching(/^@hono\/node-server: template \^0\.1\.0 != expected \^1\./),
    ]);
    expect(() => findRangeDrifts({ dependencies: { "left-pad": "^1.0.0" } }, rootPkg, demoPkg)).toThrow(
      "no source range for template dependency left-pad",
    );
  });

  it("detects a stale generated module", () => {
    const current = readFileSync(resolve(root, "src/cli/template.ts"), "utf8");
    expect(renderTemplateModule(collectTemplateFiles())).toBe(current);
    const changed = collectTemplateFiles().map((f) => (f.path === "README.md" ? { ...f, content: `${f.content}edit\n` } : f));
    expect(renderTemplateModule(changed)).not.toBe(current);
  });
});
