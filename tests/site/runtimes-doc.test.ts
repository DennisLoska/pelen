import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ENTRY_POINTS, publicSpecifier } from "../../scripts/lib/entry-points.mjs";

const doc = readFileSync(resolve(import.meta.dirname, "../../site/content/runtimes.md"), "utf8");
const rows = new Map(
  doc.split("\n")
    .filter((line) => line.startsWith("| `@pelen/kit"))
    .map((line) => {
      const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
      return [cells[0]!.replaceAll("`", ""), cells] as const;
    }),
);

describe("Runtimes docs matrix", () => {
  it("has exactly one row per manifest Entry Point", () => {
    expect([...rows.keys()].sort()).toEqual(ENTRY_POINTS.map(publicSpecifier).sort());
  });

  it("marks web entries for every Runtime and host entries for Node/Bun/Deno only", () => {
    for (const entry of ENTRY_POINTS) {
      const cells = rows.get(publicSpecifier(entry))!;
      // | Entry Point | Kind | Needs | Node | Bun | Deno | Workers | Vercel Edge |
      expect(cells[1], entry.specifier).toBe(entry.runtime);
      expect(cells[2], entry.specifier).toBe(entry.runtime === "host" ? entry.capabilities!.map((c) => `\`${c}\``).join(", ") : "—");
      expect(cells.slice(3), entry.specifier).toEqual(entry.runtime === "host" ? ["✓", "✓", "✓", "—", "—"] : ["✓", "✓", "✓", "✓", "✓"]);
    }
  });

  it("documents per-runtime servers and the migration table", () => {
    for (const needle of ["Bun.serve", "Deno.serve", "--allow-env=OPENAI_API_KEY", "export default {", "export const runtime = \"edge\"", "pelen({ env", "createNativeSystemSampler", "openCodeAuthFile", "fileEvalStore"]) {
      expect(doc, needle).toContain(needle);
    }
    expect(doc).not.toContain("nodejs_compat");
  });
});
