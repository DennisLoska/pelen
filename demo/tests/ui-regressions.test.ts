import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const demoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("demo page accessibility & regression guards", () => {
  it("marks category filter buttons in icons.tsx with aria-pressed inside a labeled group", () => {
    const source = readFileSync(join(demoRoot, "client", "pages", "icons.tsx"), "utf8");
    expect(source).toContain('role="group"');
    expect(source).toContain('aria-label="Filter icons by category"');
    expect(source).toContain("aria-pressed={category() === cat}");
  });

  it("marks orientation toggle buttons in operations.tsx with aria-pressed inside a labeled group", () => {
    const source = readFileSync(join(demoRoot, "client", "pages", "operations.tsx"), "utf8");
    expect(source).toContain('role="group"');
    expect(source).toMatch(/aria-label="[^"]*orientation[^"]*"/i);
    expect(source).toContain('aria-pressed={orientation() === "vertical"}');
    expect(source).toContain('aria-pressed={orientation() === "horizontal"}');
  });

  it("guards clipboard availability explicitly in icons.tsx before showing Copied toast", () => {
    const source = readFileSync(join(demoRoot, "client", "pages", "icons.tsx"), "utf8");
    expect(source).toContain('typeof navigator !== "undefined"');
    expect(source).toContain("navigator.clipboard");
    expect(source).toContain('typeof navigator.clipboard.writeText === "function"');
    expect(source).not.toContain("await navigator.clipboard?.writeText");
  });

  it("scopes latestToolSteps in assistant.tsx strictly to a streaming assistant last message", () => {
    const source = readFileSync(join(demoRoot, "client", "pages", "assistant.tsx"), "utf8");
    expect(source).toContain(".at(-1)");
    expect(source).toContain('status !== "streaming"');
  });

  it("binds pending attachments exclusively via createPelenChat onSession in chat-context.tsx", () => {
    const source = readFileSync(join(demoRoot, "client", "chat-context.tsx"), "utf8");
    expect(source).toMatch(/createPelenChat\(\{[\s\S]*onSession:/);
    expect(source).toContain("files.revokePending()");
    // Must not bind session inside createEffect or after await controller.send
    expect(source).not.toMatch(/createEffect\([\s\S]*files\.bindSession/);
    expect(source).not.toMatch(/await controller\.send[\s\S]*files\.bindSession/);
  });
});
