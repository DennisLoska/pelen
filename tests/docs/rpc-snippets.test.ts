import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { marked, type Tokens } from "marked";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const rpcGuide = resolve(repoRoot, "site/content/rpc.md");

/** Fence info string the client snippet needs: it references a router type the reader supplies. */
const CLIENT_FENCE_LANG = "ts no-check: imports AppRouter from reader's server module";

const blocks = marked
  .lexer(readFileSync(rpcGuide, "utf8"))
  .filter((token): token is Tokens.Code => token.type === "code");

const server = blocks.find((block) =>
  block.text.includes("export type AppRouter = typeof appRouter"),
);
const client = blocks.find((block) =>
  block.text.includes("createPelenClient<AppRouter>"),
);

describe("RPC guide paired snippets", { timeout: 30_000 }, () => {
  it("has one server snippet that exports AppRouter and one client snippet that consumes it", () => {
    expect(server).toBeDefined();
    expect(client).toBeDefined();
  });

  it("marks the client snippet no-check and keeps the AppRouter type import", () => {
    expect(client!.lang).toBe(CLIENT_FENCE_LANG);
    expect(client!.text).toMatch(
      /^import type \{ AppRouter \} from "\.\.\/server\/router";$/m,
    );
  });

  it("compiles the server snippet and the client snippet together", () => {
    const tmpDir = mkdtempSync(resolve(repoRoot, ".tmp-rpc-snippets-"));

    try {
      mkdirSync(join(tmpDir, "server"), { recursive: true });
      mkdirSync(join(tmpDir, "client"), { recursive: true });

      const serverPath = join(tmpDir, "server", "router.ts");
      const clientPath = join(tmpDir, "client", "index.ts");

      writeFileSync(serverPath, server!.text);
      writeFileSync(clientPath, client!.text);

      const program = ts.createProgram({
        rootNames: [serverPath, clientPath],
        options: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          types: ["node"],
        },
      });

      const diagnostics = ts.getPreEmitDiagnostics(program);

      expect(
        diagnostics.map((diagnostic) =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        ),
      ).toEqual([]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
