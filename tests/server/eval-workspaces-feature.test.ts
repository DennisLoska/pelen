import { describe, expect, it } from "vitest";
import { createChatEngine, memorySessionStore } from "../../src/chat/server/index.js";
import { createEvalCopilotAgent } from "../../src/eval/server/index.js";
import type { StreamEvent, TransportRequest } from "../../src/ai/index.js";
import { chatRoute, createPelenServer, evalFeature } from "../../src/server/index.js";
import { ALICE, BOB, makeWorkspaces, seedRuns, type TestUser } from "../eval/helpers.js";
import { makeMockRouter, makeScriptedTransport } from "../rpc/trpc-fixtures.js";
import { chatHeaders, url } from "./helpers.js";

const authorize = (req: Request): TestUser | null => {
  const userId = req.headers.get("x-user");
  return userId === null ? null : { userId };
};

describe("evalFeature({ workspaces })", () => {
  it("serves each principal its own workspace", async () => {
    const { workspaces } = makeWorkspaces();
    const ids = await seedRuns(workspaces.for(ALICE));
    const server = createPelenServer<TestUser>({ authorize, eval: evalFeature({ workspaces }) });
    const get = (path: string, user?: TestUser) =>
      server(new Request(url(`/api/eval${path}`), user && { headers: { "x-user": user.userId } }));

    expect((await get("/datasets")).status).toBe(401);
    expect(await (await get("/datasets", BOB)).json()).toEqual([]);
    for (const path of [`/runs/${ids.doneId}`, `/runs/${ids.activeId}/stream`, `/datasets/${ids.datasetId}`]) {
      expect((await get(path, BOB)).status, path).toBe(404);
    }
    expect((await get(`/runs/${ids.doneId}`, ALICE)).status).toBe(200);
    await workspaces.for(ALICE).cancelRun(ids.activeId);
  });

  it("requires exactly one of engine and workspaces", () => {
    const { workspaces } = makeWorkspaces();
    expect(() => evalFeature({} as never)).toThrow(TypeError);
    expect(() => evalFeature({ workspaces: {} } as never)).toThrow(TypeError);
    expect(() => evalFeature({ workspaces, engine: workspaces.for(ALICE) } as never)).toThrow(TypeError);
  });

  it("passes the principal of the request to the Eval Copilot", async () => {
    const { workspaces } = makeWorkspaces();
    await workspaces.for(ALICE).createDataset({ name: "Only for Alice" });
    const { transport, requests } = makeScriptedTransport(async function* (
      req: TransportRequest,
      call: number,
    ): AsyncIterable<StreamEvent> {
      yield { type: "start", route: req.route };
      if (call % 2 === 1) {
        yield { type: "tool-call", toolCall: { id: `t${call}`, name: "eval_list_datasets", arguments: "{}" } };
        yield { type: "finish", route: req.route, reason: "tool_calls" };
      } else {
        yield { type: "text-delta", text: "done" };
        yield { type: "finish", route: req.route, reason: "stop" };
      }
    });
    const engine = createChatEngine<TestUser>({
      router: makeMockRouter(transport, [{ id: "mock-1", capabilities: { tools: true } }]),
      agent: createEvalCopilotAgent({ workspaces }),
      store: memorySessionStore({ principal: (user) => user.userId }),
    });
    const server = createPelenServer<TestUser>({
      authorize,
      eval: evalFeature({ workspaces }),
      routes: [chatRoute({ path: "/eval/copilot", engine })],
    });
    const ask = async (user: TestUser) => {
      const res = await server(new Request(url("/api/eval/copilot"), {
        method: "POST",
        headers: { ...chatHeaders, "x-user": user.userId },
        body: JSON.stringify({ message: { content: "list" } }),
      }));
      await res.text();
      return JSON.stringify(requests.at(-1)!.request.messages);
    };
    expect(await ask(BOB)).not.toContain("Only for Alice");
    expect(await ask(ALICE)).toContain("Only for Alice");
  });
});
