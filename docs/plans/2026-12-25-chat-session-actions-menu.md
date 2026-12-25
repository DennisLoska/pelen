# Chat Session Actions Menu and Rename Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the hover trash icon on `ChatSessionList` cards with a three-dot actions menu offering Rename (end to end from store to UI), consumer-defined actions, and the existing confirmed Delete.

**Auto-approved:** true (`auto-approve: true`, from the committed spec header)

**Risk tier:** `T2` (one merged review per wave)

**Architecture:** An optional `ChatSessionStore.rename` seam backs `ChatEngine.renameSession`, `PATCH /chat/sessions/:id` and tRPC `chat.renameSession`. All of them share one title normalizer in `@pelen/kit/chat`. `ChatSessionList` keys rows by session ID, owns the menu, inline rename and delete confirmation state, and accepts data-driven `sessionActions`. The demo adds SQLite persistence and an "Export as Markdown" custom action.

**Tech Stack:** TypeScript (strict ESM), SolidJS 1.9, `@kobalte/core` DropdownMenu, Tailwind v4, tRPC v11, Zod v4, Vitest, Testing Library, vitest-axe, Playwright, `node:sqlite`.

---

## Spec corrections found in the code

These override the spec text. Reviewers must not report them as deviations.

| # | Spec statement | What the code requires | Plan decision |
| --- | --- | --- | --- |
| C1 | `session-title.ts` is not re-exported from the `@pelen/kit/chat` barrel | `scripts/build-ui.mjs` and `tests/boundaries.test.ts` reject any `src/ui` import from chat except `../../chat/index.js` | Export `normalizeChatSessionTitle` and `MAX_CHAT_SESSION_TITLE_CHARS` from the barrel. Update the public API test and document both in `site/content/chat.md`. |
| C2 | `e.preventDefault()` in `onCloseAutoFocus` stops Kobalte refocusing the trigger | Kobalte's `DropdownMenuContent` calls the callback, then focuses the trigger regardless of `defaultPrevented` | Change row state synchronously in the callback, then move focus in `queueMicrotask`, which runs after Kobalte's focus call. |
| C3 | Escape inside the menu uses `on:keydown` with `stopPropagation` | Menu content is portaled, and Kobalte closes on a `document` listener, so stopping the event at the content would leave the menu open | While a menu is open, a capture-phase `document` listener prevents and stops Escape, then closes the controlled menu. Inline rename still uses `on:keydown` on the row. |
| C4 | `ChatEngineError("invalid_request", ..., 400)` | The constructor is `(code, status, safeError)` | Use the real argument order. |
| C5 | Public API snapshot gains `ChatSessionAction` | The snapshot lists `Object.keys(ui)`, which has no types | Leave the UI snapshot unchanged and add an `expectTypeOf` test. |
| C6 | `dateFormat` prop, `updated_at` column | The prop is `formatDate`, the column is `updatedAt` | Use the real names. |
| C7 | Not mentioned | `dropdown-menu.tsx` is classified as "UI without a Demo Surface" | Reclassify it to the chat surface in Task 3, or `verification-reach.test.ts` fails. |
| C8 | Not mentioned | `scripts/build-skills.mjs` caps each skill below 12,000 bytes. `pelen-chat` is at 11,749 and `pelen-ui` at 11,462 | Use the short wording given in Task 5. |

## File map

| File | Responsibility |
| --- | --- |
| `src/chat/session-title.ts` (new) | Title limit and normalizer |
| `src/chat/server/read-body.ts` (new) | Bounded body reader, moved out of `handler.ts` |
| `src/chat/server/{types,chat-engine,sessions-handler}.ts`, `stores/memory.ts` | Rename seam, engine method, HTTP route |
| `src/server/features/chat.ts`, `src/rpc/server/routers/chat.ts` | Transport exposure |
| `src/ui/chat/chat-session-list.tsx` | Menu, inline rename, stable rows |
| `demo/src/lib/export-chat.ts` (new) | Markdown formatting and download |

## Execution rules

- Work in `/home/dennis/work/pelen-chat-session-actions` on `feat/chat-session-actions-menu`.
- `tester` writes the red tests and leaves them uncommitted. `implementer` makes them green and commits tests and code together.
- Run the verify skill before each source commit, and add the session's commit attribution trailer.
- Never write U+2014 in code, docs or commit messages.
- `dist/` does not exist in this checkout. Before Task 1, run `npm run build` and expect exit code 0.
- Record each wave base with `git rev-parse HEAD` before its first task.

---

# Wave 1: Backend and RPC

## Task 1: Title normalizer, store seam, memory store, and engine rename

**Preserves:** the Chat Session Store seam. `rename` is optional, so custom stores stay source-compatible.

**Files:**
- Create: `src/chat/session-title.ts`
- Modify: `src/chat/index.ts`, `src/chat/server/types.ts:18-42`, `src/chat/server/stores/memory.ts:186-233`
- Modify: `src/chat/server/chat-engine.ts:48-96,228-233,289-296,1212-1232`
- Modify: `tests/chat/server/handler-hardening.test.ts:505-512`, `tests/public-api.test.ts:154-184`, `tests/__snapshots__/public-api.test.ts.snap`
- Test: `tests/chat/session-title.test.ts` (new), `tests/chat/server/memory-store.test.ts`, `tests/chat/server/sessions-and-engine.test.ts`

- [ ] **Step 1: Write the failing normalizer test**

Create `tests/chat/session-title.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { MAX_CHAT_SESSION_TITLE_CHARS, normalizeChatSessionTitle } from "../../src/chat/index.js";

describe("normalizeChatSessionTitle", () => {
  it.each([
    ["  Launch   plan  ", "Launch plan"],
    ["Line one\r\nline\ttwo", "Line one line two"],
    ["a\u0000\u001f\u007fb", "a b"],
    ["\u00a0Caf\u00e9\u2003menu\u00a0", "Caf\u00e9 menu"],
  ])("normalizes %j", (input, expected) => {
    expect(normalizeChatSessionTitle(input)).toBe(expected);
  });

  it.each(["", "   ", "\n\t", "\u0000\u007f"])("rejects the empty title %j", (input) => {
    expect(normalizeChatSessionTitle(input)).toBeNull();
  });

  it("limits titles to 200 UTF-16 code units after normalizing", () => {
    expect(MAX_CHAT_SESSION_TITLE_CHARS).toBe(200);
    expect(normalizeChatSessionTitle("x".repeat(200))).toHaveLength(200);
    expect(normalizeChatSessionTitle("x".repeat(201))).toBeNull();
    expect(normalizeChatSessionTitle(`  ${"x".repeat(200)}  `)).toHaveLength(200);
    expect(normalizeChatSessionTitle("\u{1F600}".repeat(100))).toHaveLength(200);
    expect(normalizeChatSessionTitle("\u{1F600}".repeat(101))).toBeNull();
  });
});
```

- [ ] **Step 2: Write the failing store tests**

Append inside `describe("memorySessionStore")` in `tests/chat/server/memory-store.test.ts`:

```ts
  it("renames without changing updatedAt, list order or eviction order", async () => {
    let seq = 0;
    let time = 1_000;
    const store = memorySessionStore({ idFactory: () => `s${++seq}`, maxSessions: 2, now: () => (time += 1) });
    const a = await store.create(undefined);
    const b = await store.create(undefined);
    const before = await store.list(undefined);

    expect(await store.rename!(undefined, a.id, "Renamed")).toBe(true);
    const after = await store.list(undefined);
    expect(after.map((s) => s.id)).toEqual([b.id, a.id]);
    expect(after.map((s) => s.updatedAt)).toEqual(before.map((s) => s.updatedAt));
    expect(after[1]!.title).toBe("Renamed");

    await store.create(undefined);
    expect(await store.load(undefined, a.id)).toBeNull();
    expect(await store.load(undefined, b.id)).not.toBeNull();
  });

  it("keeps an explicit title across append and truncate", async () => {
    const store = memorySessionStore({ idFactory: () => "s" });
    const { id } = await store.create(undefined);
    await store.append(undefined, id, [msg("1", "user", "Derived title")]);
    await store.rename!(undefined, id, "Explicit title");
    await store.append(undefined, id, [msg("2", "assistant", "Reply")]);
    await store.truncate(undefined, id, 0);
    expect((await store.list(undefined))[0]!.title).toBe("Explicit title");
  });

  it("returns false when renaming an unknown or foreign session", async () => {
    const store = memorySessionStore({ principal: (ctx: string) => ctx, idFactory: () => "id" });
    const { id } = await store.create("alice", { title: "Private" });
    expect(await store.rename!("bob", id, "Taken over")).toBe(false);
    expect(await store.rename!("alice", "missing", "Nope")).toBe(false);
    expect((await store.list("alice"))[0]!.title).toBe("Private");
  });
```

- [ ] **Step 3: Write the failing engine tests**

In `tests/chat/server/sessions-and-engine.test.ts`, extend the `./fakes.js` import to `import { fakeRouter, readSSE } from "./fakes.js";` and append:

```ts
describe("ChatEngine.renameSession", () => {
  const alice: UserCtx = { userId: "alice" };
  const bob: UserCtx = { userId: "bob" };
  const makeStore = () =>
    memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId, idFactory: () => "sess-1" });

  it("normalizes the title and isolates principals", async () => {
    const store = makeStore();
    const { id } = await store.create(alice);
    const engine = createChatEngine<UserCtx>({ router: fakeRouter, store });
    expect(await engine.renameSession(alice, id, "  Launch \n plan ")).toBe(true);
    expect((await engine.listSessions(alice))[0]!.title).toBe("Launch plan");
    expect(await engine.renameSession(bob, id, "Mine now")).toBe(false);
    expect(await engine.renameSession(alice, "missing", "Nope")).toBe(false);
  });

  it.each([
    ["sess-1", "   "],
    ["sess-1", "x".repeat(201)],
    ["", "Valid"],
    ["x".repeat(201), "Valid"],
  ])("rejects id %j with title %j before calling the store", async (id, title) => {
    const store = makeStore();
    const rename = vi.spyOn(store, "rename");
    const engine = createChatEngine<UserCtx>({ router: fakeRouter, store });
    await expect(engine.renameSession(alice, id, title)).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      safeError: { code: "bad_request", retryable: false },
    });
    expect(rename).not.toHaveBeenCalled();
  });

  it("reports a store without rename as unsupported", async () => {
    const store = { ...makeStore() };
    delete store.rename;
    const engine = createChatEngine<UserCtx>({ router: fakeRouter, store });
    const error = await engine.renameSession(alice, "sess-1", "Valid").catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ChatEngineError);
    expect(error).toMatchObject({ code: "unsupported", status: 501 });
  });

  it("renames during an active turn without aborting it", async () => {
    const store = makeStore();
    const { id } = await store.create(alice);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const inTurn = new Promise<void>((resolve) => { started = resolve; });
    const engine = createChatEngine<UserCtx>({
      router: fakeRouter,
      store,
      streamAdapter: async (input) => {
        started();
        await gate;
        input.onText("done");
        return { text: "done", reasoning: "", toolCalls: [], finish: "stop" };
      },
    });
    const events: ChatEvent[] = [];
    const turn = (async () => {
      for await (const event of engine.streamTurn(alice, { sessionId: id, message: { content: "hi" } })) {
        events.push(event);
      }
    })();
    await inTurn;
    expect(await engine.renameSession(alice, id, "Renamed live")).toBe(true);
    release();
    await turn;
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect((await store.list(alice))[0]).toMatchObject({ title: "Renamed live", messageCount: 2 });
  });
});
```

In `tests/public-api.test.ts`, add `"normalizeChatSessionTitle"` and `"MAX_CHAT_SESSION_TITLE_CHARS"` to the `Object.keys(chat)` list at line 154.

- [ ] **Step 4: Verify red**

Run: `npx vitest run --project node tests/chat/session-title.test.ts tests/chat/server/memory-store.test.ts tests/chat/server/sessions-and-engine.test.ts`

Expected: FAIL with `normalizeChatSessionTitle is not a function`, `store.rename is not a function` and `engine.renameSession is not a function`. Existing tests pass.

- [ ] **Step 5: Implement the normalizer**

Create `src/chat/session-title.ts`:

```ts
/** Maximum length of an explicit Chat Session title, in UTF-16 code units. */
export const MAX_CHAT_SESSION_TITLE_CHARS = 200;

/**
 * Normalizes a user-supplied Chat Session title to a single trimmed line.
 *
 * Runs of whitespace and control characters collapse to one space.
 *
 * @param value - Raw title text.
 * @returns The normalized title, or `null` when it is empty or longer than
 * {@link MAX_CHAT_SESSION_TITLE_CHARS}. Titles are never truncated.
 * @example
 * ```ts
 * import { normalizeChatSessionTitle } from "@pelen/kit/chat";
 *
 * normalizeChatSessionTitle("  Launch   plan "); // "Launch plan"
 * normalizeChatSessionTitle("   "); // null
 * ```
 */
export function normalizeChatSessionTitle(value: string): string | null {
  const title = value.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return title.length > 0 && title.length <= MAX_CHAT_SESSION_TITLE_CHARS ? title : null;
}
```

Add to `src/chat/index.ts` after the `stored-types.js` export:

```ts
export { MAX_CHAT_SESSION_TITLE_CHARS, normalizeChatSessionTitle } from "./session-title.js";
```

- [ ] **Step 6: Implement the store seam**

Add to `ChatSessionStore` in `src/chat/server/types.ts`, after `delete`:

```ts
  /**
   * Sets an explicit title. Returns `false` if the session is unknown or foreign.
   *
   * Must not change `updatedAt` or list order. Later appends and truncates keep the title.
   * Optional: without it, rename requests fail with status `501`.
   */
  rename?(ctx: Ctx, id: string, title: string): Promise<boolean>;
```

Add to the `store` object in `src/chat/server/stores/memory.ts`, after `delete`:

```ts
    async rename(ctx, id, nextTitle) {
      const session = sessionsOf(ctx)?.get(id);
      if (session === undefined) {
        return false;
      }
      // No touch(): a rename must not affect updatedAt, list order or eviction order.
      session.title = nextTitle;
      return true;
    },
```

Update the `MemorySession.title` comment to `/** Explicit title set at creation or by rename; when absent the title is derived from messages. */`.

- [ ] **Step 7: Implement the engine method**

In `src/chat/server/chat-engine.ts`:

1. Import `normalizeChatSessionTitle` from `"../session-title.js"`.
2. Add `| "unsupported"` to `ChatEngineErrorCode`. Change its summary to `Reason a {@link ChatEngine} refuses a request.` and end the status list with `` `"internal"` `500` and `"unsupported"` `501` ``.
3. Change both `400 | 404 | 409 | 500` unions to `400 | 404 | 409 | 500 | 501`.
4. Add to `ENGINE_MESSAGES`:

```ts
  invalidRename: "A session ID and a title of 1 to 200 characters are required.",
  renameUnsupported: "Session renaming is not supported by the configured store.",
```

5. Add `const MAX_SESSION_ID_CHARS = 200;` beside `DEFAULT_MAX_MESSAGE_CHARS`.
6. Add to the `ChatEngine` interface after `deleteSession`:

```ts
  /**
   * Sets an explicit session title without changing its position in the list or its active turn.
   * @param ctx - Request context that scopes the Chat Session.
   * @param id - Session ID to rename.
   * @param title - New title, normalized with `normalizeChatSessionTitle` from `@pelen/kit/chat`.
   * @returns Resolves to `false` when the session is unknown or foreign.
   * @throws {@link ChatEngineError} Rejects with `"invalid_request"` for an invalid ID or title,
   * and `"unsupported"` when the store has no {@link ChatSessionStore.rename}.
   */
  renameSession(ctx: Ctx, id: string, title: string): Promise<boolean>;
```

7. Add to the `engine` object after `deleteSession`:

```ts
    async renameSession(ctx, id, title) {
      const normalized = normalizeChatSessionTitle(title);
      if (id.length === 0 || id.length > MAX_SESSION_ID_CHARS || normalized === null) {
        throw new ChatEngineError("invalid_request", 400, {
          code: "bad_request",
          message: ENGINE_MESSAGES.invalidRename,
          retryable: false,
        });
      }
      if (store.rename === undefined) {
        throw new ChatEngineError("unsupported", 501, {
          code: "bad_request",
          message: ENGINE_MESSAGES.renameUnsupported,
          retryable: false,
        });
      }
      return store.rename(ctx, id, normalized);
    },
```

Add `renameSession: async () => false,` to the fake engine in `tests/chat/server/handler-hardening.test.ts:511`.

- [ ] **Step 8: Verify green**

Run: `npm run build && npx vitest run --project node tests/chat tests/public-api.test.ts tests/boundaries.test.ts -u`

Expected: PASS. `git diff tests/__snapshots__` shows only the two new chat exports.

Run: `npm run typecheck && npm run lint`

Expected: exit code 0.

- [ ] **Step 9: Commit**

```bash
git add src/chat tests/chat tests/public-api.test.ts tests/__snapshots__/public-api.test.ts.snap
git commit -m "feat(chat): add session rename to the store seam and chat engine"
```

## Task 2: HTTP PATCH, Pelen Server route, and tRPC mutation

**Preserves:** the Chat Sessions Handler contract. Foreign and unknown sessions stay indistinguishable.

**Files:**
- Create: `src/chat/server/read-body.ts`
- Modify: `src/chat/server/handler.ts:201-241`, `src/chat/server/sessions-handler.ts`
- Modify: `src/server/features/chat.ts:31,100,300-306`, `src/rpc/server/routers/chat.ts`
- Test: `tests/chat/server/sessions-engine.test.ts`, `tests/chat/server/sessions-and-engine.test.ts:435`, `tests/server/features.test.ts`, `tests/rpc/trpc-fullstack.test.ts`

- [ ] **Step 1: Write the failing handler tests**

In `tests/chat/server/sessions-engine.test.ts`, add `import type { ChatSessionStore } from "../../../src/chat/server/types.js";` and append:

```ts
describe.each(["store", "engine"] as const)("createChatSessionsHandler PATCH /:id (%s mode)", (mode) => {
  const base = "http://x/api/chat/sessions";

  async function setup(change: (store: ChatSessionStore<string>) => void = () => {}) {
    const store = { ...memorySessionStore<string>({ idFactory: () => "s1" }) };
    await store.create("alice", { title: "Before" });
    change(store);
    const errors: unknown[] = [];
    const common = {
      basePath: "/api/chat/sessions",
      authorize: (req: Request) => req.headers.get("x-user"),
      onError: (err: unknown) => void errors.push(err),
    };
    const handler =
      mode === "store"
        ? createChatSessionsHandler<string>({ ...common, store })
        : createChatSessionsHandler<string>({
            ...common,
            engine: createChatEngine<string>({ router: fakeRouter, store }),
          });
    return { store, handler, errors };
  }

  const patch = (body: string, headers: Record<string, string> = {}, id = "s1") =>
    new Request(`${base}/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-user": "alice", ...headers },
      body,
    });

  it("renames with a normalized title", async () => {
    const { store, handler } = await setup();
    const res = await handler(patch(JSON.stringify({ title: "  After \n rename " })));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ renamed: true });
    expect((await store.list("alice"))[0]!.title).toBe("After rename");
  });

  it.each([
    ["malformed JSON", "{"],
    ["an array", "[]"],
    ["null", "null"],
    ["a missing title", "{}"],
    ["a non-string title", '{"title":1}'],
    ["a blank title", '{"title":"  "}'],
    ["a long title", JSON.stringify({ title: "x".repeat(201) })],
  ])("rejects %s with 400", async (_name, body) => {
    const { store, handler } = await setup();
    const res = await handler(patch(body));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("bad_request");
    expect((await store.list("alice"))[0]!.title).toBe("Before");
  });

  it("authorizes before reading the body", async () => {
    const { handler } = await setup();
    const req = new Request(`${base}/s1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect((await handler(req)).status).toBe(401);
    expect(req.bodyUsed).toBe(false);
  });

  it("answers 415, 413 and 405", async () => {
    const { handler } = await setup();
    expect((await handler(patch('{"title":"x"}', { "content-type": "text/plain" }))).status).toBe(415);
    expect((await handler(patch(JSON.stringify({ title: "x".repeat(9_000) })))).status).toBe(413);
    expect((await handler(patch('{"title":"x"}', { "content-type": "application/json; charset=utf-8" }))).status).toBe(200);
    const put = await handler(new Request(`${base}/s1`, { method: "PUT", headers: { "x-user": "alice" } }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("GET, PATCH, DELETE");
  });

  it("gives foreign and unknown sessions the same 404", async () => {
    const { handler } = await setup();
    const foreign = await handler(patch('{"title":"x"}', { "x-user": "bob" }));
    const missing = await handler(patch('{"title":"x"}', {}, "missing"));
    expect([foreign.status, missing.status]).toEqual([404, 404]);
    expect(await foreign.json()).toEqual(await missing.json());
  });

  it("answers 501 without reporting an error when the store cannot rename", async () => {
    const { handler, errors } = await setup((store) => { delete store.rename; });
    const res = await handler(patch('{"title":"x"}'));
    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({
      error: {
        code: "bad_request",
        message: "Session renaming is not supported by the configured store.",
        retryable: false,
      },
    });
    expect(errors).toEqual([]);
  });

  it("reports store failures and answers a sanitized 500", async () => {
    const { handler, errors } = await setup((store) => {
      store.rename = async () => { throw new Error("db password leaked"); };
    });
    const res = await handler(patch('{"title":"x"}'));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("password");
    expect(errors).toHaveLength(1);
  });
});
```

In `tests/chat/server/sessions-and-engine.test.ts:435`, change the expected `allow` value to `"GET, PATCH, DELETE"`.

- [ ] **Step 2: Write the failing feature tests**

In `tests/server/features.test.ts`, change `"GET,DELETE"` for `/api/chat/sessions/:id` to `"GET,PATCH,DELETE"` and add inside `describe("feature mounting")`:

```ts
  it("renames a session through PATCH and guards its origin and content type", async () => {
    const store = memorySessionStore<string>({ idFactory: () => "s1" });
    await store.create("alice", { title: "Before" });
    const pelen = createPelenServer({
      router: offlineRouter(),
      authorize: () => "alice",
      chat: chatFeature({ store }),
    });
    const patch = (headers: Record<string, string>) =>
      pelen(new Request(url("/api/chat/sessions/s1"), {
        method: "PATCH",
        headers,
        body: JSON.stringify({ title: "After" }),
      }));

    expect((await patch({ "content-type": "application/json", origin: "https://evil.example" })).status).toBe(403);
    expect((await patch({ "content-type": "text/plain" })).status).toBe(415);
    expect((await store.list("alice"))[0]!.title).toBe("Before");

    const ok = await patch({ "content-type": "application/json" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ renamed: true });
    expect((await store.list("alice"))[0]!.title).toBe("After");
  });
```

- [ ] **Step 3: Write the failing tRPC tests**

In `tests/rpc/trpc-fullstack.test.ts`, insert before the `deleteSession` call in section 2:

```ts
    expect(await client.chat.renameSession.mutate({ id: sessionId, title: "  Renamed   chat " })).toEqual({ renamed: true });
    expect((await client.chat.listSessions.query())[0]?.title).toBe("Renamed chat");
    expect(await client.chat.renameSession.mutate({ id: "missing", title: "Nope" })).toEqual({ renamed: false });
    for (const title of ["   ", "x".repeat(201)]) {
      await expect(client.chat.renameSession.mutate({ id: sessionId, title })).rejects.toMatchObject({
        data: { code: "BAD_REQUEST" },
      });
    }
```

Append at the end of the file:

```ts
describe("createChatTrpcRouter renameSession", () => {
  it("maps an unsupported store to NOT_IMPLEMENTED", async () => {
    const { transport } = makeScriptedTransport(async function* (req) {
      yield { type: "start", route: req.route };
      yield { type: "finish", route: req.route, reason: "stop" };
    });
    const store = { ...memorySessionStore<TestCtx>({ principal: (ctx) => ctx.userId }) };
    delete store.rename;
    const engine = createChatEngine<TestCtx>({
      router: createRouter({
        providers: [custom({ id: "mock", defaultModel: "mock-1", models: [{ id: "mock-1" }], transport })],
      }),
      store,
    });
    const caller = createChatTrpcRouter({ engine }).createCaller({ userId: "user-1" });
    await expect(caller.renameSession({ id: "s1", title: "Valid" })).rejects.toMatchObject({
      code: "NOT_IMPLEMENTED",
    });
  });
});
```

- [ ] **Step 4: Verify red**

Run: `npx vitest run --project node tests/chat/server/sessions-engine.test.ts tests/chat/server/sessions-and-engine.test.ts tests/server/features.test.ts tests/rpc/trpc-fullstack.test.ts`

Expected: FAIL with `405` where `PATCH` statuses are expected, the old route manifest, and no `renameSession` procedure.

- [ ] **Step 5: Extract the bounded body reader**

Create `src/chat/server/read-body.ts` and move `TOO_LARGE` and `readBody` there from `handler.ts` with the function body unchanged:

```ts
/** Marks a request body that exceeded its byte limit. */
export const TOO_LARGE = Symbol("too-large");

/** Reads a request body as text, stopping as soon as it exceeds `maxBytes`. */
export async function readBody(req: Request, maxBytes: number): Promise<string | typeof TOO_LARGE> {
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    await req.body?.cancel().catch(() => {});
    return TOO_LARGE;
  }
  if (req.body === null) {
    return "";
  }
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        return TOO_LARGE;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    // Always release the body: cancel unfinished reads (oversize or read error), then drop the lock.
    if (!complete) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock already released.
    }
  }
  return text + decoder.decode();
}
```

In `handler.ts`, delete the moved code and add `import { readBody, TOO_LARGE } from "./read-body.js";`. Leave the copy in `ai-settings.ts` alone because its cancellation behavior differs.

- [ ] **Step 6: Implement `PATCH /:id`**

In `src/chat/server/sessions-handler.ts`, replace the engine type import and add:

```ts
import { normalizeChatSessionTitle } from "../session-title.js";
import { ChatEngineError, type ChatEngine } from "./chat-engine.js";
import { readBody, TOO_LARGE } from "./read-body.js";
```

Add beside `MAX_ID_CHARS`, and extend `SESSION_MESSAGES`:

```ts
const MAX_RENAME_BODY_BYTES = 8_192;

  // SESSION_MESSAGES additions:
  unsupportedMediaType: "Content-Type must be application/json.",
  tooLarge: "Request body is too large.",
  invalidRename: "Request body must be a JSON object with a title of 1 to 200 characters.",
  renameUnsupported: "Session renaming is not supported by the configured store.",
```

Add before the `createChatSessionsHandler` doc comment:

```ts
/** Reads the normalized title of a rename request, or the error response to send instead. */
async function readRenameTitle(req: Request): Promise<string | Response> {
  const mediaType = req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    void req.body?.cancel().catch(() => {});
    return badRequest(415, SESSION_MESSAGES.unsupportedMediaType);
  }
  let body: unknown;
  try {
    const raw = await readBody(req, MAX_RENAME_BODY_BYTES);
    if (raw === TOO_LARGE) {
      return badRequest(413, SESSION_MESSAGES.tooLarge);
    }
    body = JSON.parse(raw);
  } catch {
    return badRequest(400, SESSION_MESSAGES.invalidRename);
  }
  const value =
    typeof body === "object" && body !== null && "title" in body ? body.title : undefined;
  const title = typeof value === "string" ? normalizeChatSessionTitle(value) : null;
  return title ?? badRequest(400, SESSION_MESSAGES.invalidRename);
}
```

Replace the item method check:

```ts
    if (route.kind === "item" && method !== "GET" && method !== "PATCH" && method !== "DELETE") {
      return badRequest(405, SESSION_MESSAGES.methodNotAllowed, { allow: "GET, PATCH, DELETE" });
    }
```

Insert after the `GET` branch and before `const deleted =`:

```ts
      if (method === "PATCH") {
        const title = await readRenameTitle(req);
        if (title instanceof Response) {
          return title;
        }
        let renamed: boolean;
        if (engine !== undefined) {
          renamed = await engine.renameSession(ctx, route.id, title);
        } else if (opts.store.rename === undefined) {
          return badRequest(501, SESSION_MESSAGES.renameUnsupported);
        } else {
          renamed = await opts.store.rename(ctx, route.id, title);
        }
        return renamed
          ? jsonResponse(200, { renamed: true })
          : badRequest(404, SESSION_MESSAGES.notFound);
      }
```

Start the final `catch` with:

```ts
      if (err instanceof ChatEngineError) {
        return jsonError(err.status, err.safeError);
      }
```

Update TSDoc in the same file:
- Both security notes: `` `PATCH /:id` and `DELETE /:id` mutate server state ``.
- Engine option: `` `listSessions` / `getSession` / `renameSession` / `deleteSession` ``.
- `basePath`: `` `/:id` for get/rename/delete ``.
- Route list: ``- `PATCH /:id` with `{ title }` -> `{ renamed: true }` (or `404`)``.
- `@remarks`: add `413` for oversized bodies, `415` for non-JSON bodies and `501` for a store without `rename`.

- [ ] **Step 7: Wire the server feature and tRPC**

In `src/server/features/chat.ts`, change the item route to:

```ts
            methods: ["GET", "PATCH", "DELETE"],
            pattern: "/chat/sessions/:id",
            contentTypes: () => JSON_ONLY,
```

Update both TSDoc mentions (lines 31 and 100) from `` `GET`/`DELETE` `` to `` `GET`/`PATCH`/`DELETE` ``.

In `src/rpc/server/routers/chat.ts`:

```ts
import { normalizeChatSessionTitle } from "../../../chat/index.js";

const RenameSessionInputSchema = SessionIdInputSchema.extend({
  title: z
    .string()
    .refine((value) => normalizeChatSessionTitle(value) !== null, "Title must be 1-200 characters"),
});
```

Add to the `switch` in `mapChatEngineError`:

```ts
    case 501:
      return new TRPCError({ code: "NOT_IMPLEMENTED", message: err.safeError.message });
```

Add after `deleteSession`:

```ts
    renameSession: t.procedure.input(RenameSessionInputSchema).mutation(async ({ ctx, input }) => {
      try {
        const renamed = await opts.engine.renameSession(
          resolveServiceContext<Ctx>(ctx),
          input.id,
          input.title,
        );
        return { renamed };
      } catch (err) {
        if (err instanceof ChatEngineError) {
          throw mapChatEngineError(err);
        }
        throw err;
      }
    }),
```

In the router TSDoc, list `renameSession({ id, title })` resolving to `{ renamed }`, and state that status 501 becomes `NOT_IMPLEMENTED`.

- [ ] **Step 8: Verify green**

Run: `npm run build && npx vitest run --project node tests/chat tests/server tests/rpc tests/boundaries.test.ts`

Expected: PASS.

Run: `npm run typecheck && npm run lint`

Expected: exit code 0.

- [ ] **Step 9: Commit**

```bash
git add src/chat/server src/server/features/chat.ts src/rpc/server/routers/chat.ts tests/chat/server tests/server/features.test.ts tests/rpc/trpc-fullstack.test.ts
git commit -m "feat(chat,server,rpc): rename sessions over PATCH and tRPC"
```

## Wave 1 checkpoint: merged T2 review

- [ ] Dispatch one `task-reviewer` with `merged-reviewer-prompt.md` on `<wave-1-base>..HEAD`.
- [ ] Focus: authorization before body read, identical 404s, no raw errors on the wire, unchanged `updatedAt` and eviction order, optional store method.
- [ ] Fix confirmed red findings and rerun the Task 2 Step 8 commands before Wave 2.

---

# Wave 2: UI

## Task 3: Actions menu, inline rename, custom actions, and stable rows

**Preserves:** `onBulkDelete`, `confirmDelete`, `formatDate` and `collapsible` behavior from PR #352. The icon catalog stays at 68 icons.

**Files:**
- Modify: `src/ui/primitives/dropdown-menu.tsx:109-115`, `src/ui/chat/chat-session-list.tsx`, `src/ui/index.ts:248`
- Modify: `scripts/lib/verification-matrix.mjs:213-218,370`, `tests/scripts/verification-matrix.test.ts:47,198`
- Test: `tests/ui/chat-session-list.test.tsx`, `tests/ui/chat-sidebar.test.tsx`, `tests/ui/public-api.test.tsx`

- [ ] **Step 1: Add test helpers and migrate the delete tests**

In `tests/ui/chat-session-list.test.tsx`, import `waitFor` from `@solidjs/testing-library`, import `type ChatSessionAction` from the component module, and add below `SESSIONS`:

```tsx
type User = ReturnType<typeof userEvent.setup>;
const menuButton = (title: string) => screen.getByRole("button", { name: `Actions for ${title}` });
async function openMenu(user: User, title: string): Promise<HTMLElement> {
  await user.click(menuButton(title));
  return screen.findByRole("menu");
}
async function choose(user: User, title: string, item: string): Promise<void> {
  await openMenu(user, title);
  await user.click(await screen.findByRole("menuitem", { name: item }));
}
async function chooseDelete(user: User, title: string): Promise<HTMLElement> {
  await choose(user, title, "Delete");
  const cancel = await screen.findByRole("button", { name: `Cancel delete ${title}` });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  return cancel;
}
```

Apply these exact migrations:

| Existing test | Change |
| --- | --- |
| compact header (line 48) | Query `/actions for telemetry chat/i` instead of `/delete telemetry chat/i` |
| immediate delete (line 109) | Create `const user = userEvent.setup()` and use `await choose(user, "Telemetry chat", "Delete")` |
| touch visibility (line 133) | Rename to "keeps the actions button visible on touch devices" and use the assertions below |
| confirmDelete two-step (line 153) | Create a user and replace both delete clicks with `await chooseDelete(user, "Telemetry chat")` |
| unified card (line 195) | Use `menuButton("Telemetry chat")` instead of the delete button |
| focus and cancel (line 227) | Replace each delete click with `chooseDelete`. After Escape and Cancel, expect focus on `menuButton("Telemetry chat")` |
| native Escape (line 292) | Same replacements. The focus target is `menuButton("Telemetry chat")` |
| full-width cards (line 357) | Replace the delete click with `chooseDelete` |

```tsx
    const classes = menuButton("Telemetry chat").className.split(/\s+/);
    expect(classes).toContain("size-8");
    expect(classes).toContain("[@media(pointer:fine)]:size-6");
    const reveal = menuButton("Telemetry chat").parentElement!.className.split(/\s+/);
    expect(reveal).toContain("[@media(hover:hover)]:opacity-0");
    expect(reveal).not.toContain("opacity-0");
    expect(reveal).toContain("group-hover:opacity-100");
    expect(reveal).toContain("group-has-[:focus-visible]:opacity-100");
    expect(reveal).toContain("group-data-[menu-open=true]:opacity-100");
```

- [ ] **Step 2: Write the failing menu and rename tests**

Append to `tests/ui/chat-session-list.test.tsx`:

```tsx
describe("ChatSessionList actions menu", () => {
  const base = { sessions: SESSIONS, onSelect: () => {}, onNew: () => {} };

  it("renders no trigger without an available action", () => {
    render(() => <ChatSessionList {...base} sessionActions={() => []} />);
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  });

  it("offers only Delete, without a separator, when only onDelete is set", async () => {
    const user = userEvent.setup();
    render(() => <ChatSessionList {...base} onDelete={() => {}} />);
    await openMenu(user, "Telemetry chat");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Delete"]);
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("orders Rename, custom actions, separator and Delete, and passes the current session", async () => {
    const user = userEvent.setup();
    const learn = vi.fn();
    const onSelect = vi.fn();
    const actions = (session: ChatSessionSummary): readonly ChatSessionAction[] => [
      { id: "learn", label: "Learn from chat", icon: () => <svg data-testid="learn-icon" />, onSelect: learn },
      { id: "purge", label: "Purge", destructive: true, disabled: session.id === "s1", onSelect: vi.fn() },
    ];
    render(() => (
      <ChatSessionList {...base} onSelect={onSelect} onRename={() => {}} sessionActions={actions} onDelete={() => {}} />
    ));
    const menu = await openMenu(user, "Telemetry chat");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Rename", "Learn from chat", "Purge", "Delete",
    ]);
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(screen.getByTestId("learn-icon")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Purge" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("menuitem", { name: "Purge" })).toHaveClass("text-destructive");
    expect(await axe(menu)).toHaveNoViolations();

    await user.click(screen.getByRole("menuitem", { name: "Learn from chat" }));
    expect(learn).toHaveBeenCalledExactlyOnceWith(SESSIONS[0]);
    expect(onSelect).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));
  });

  it("supports the keyboard from trigger to rename input", async () => {
    const user = userEvent.setup();
    render(() => <ChatSessionList {...base} onRename={() => {}} onDelete={() => {}} />);
    menuButton("Telemetry chat").focus();
    await user.keyboard("{Enter}");
    const rename = await screen.findByRole("menuitem", { name: "Rename" });
    await waitFor(() => expect(document.activeElement).toBe(rename));
    await user.keyboard("{Enter}");
    const input = await screen.findByRole("textbox", { name: "Rename Telemetry chat" });
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it("marks only the row with the open menu and hides triggers in selection mode", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ChatSessionList {...base} onDelete={() => {}} onBulkDelete={() => {}} />
    ));
    const cards = container.querySelectorAll("nav li");
    await openMenu(user, "Telemetry chat");
    expect(cards[0]).toHaveAttribute("data-menu-open", "true");
    await user.click(menuButton("Theme polish"));
    await waitFor(() => {
      expect(cards[0]).not.toHaveAttribute("data-menu-open");
      expect(cards[1]).toHaveAttribute("data-menu-open", "true");
    });
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  });
});

describe("ChatSessionList inline rename", () => {
  function deferred() {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  async function startRename(onRename: (id: string, title: string) => void | Promise<void>) {
    const user = userEvent.setup();
    const [sessions, setSessions] = createSignal(SESSIONS);
    const view = render(() => (
      <main>
        <ChatSessionList sessions={sessions()} onSelect={() => {}} onNew={() => {}} onRename={onRename} />
      </main>
    ));
    await choose(user, "Telemetry chat", "Rename");
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Rename Telemetry chat" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    return { user, input, sessions, setSessions, ...view };
  }

  it("prefills and selects the title, then saves the normalized draft", async () => {
    const onRename = vi.fn();
    const { user, input, container } = await startRename(onRename);
    expect(input).toHaveValue("Telemetry chat");
    expect(input).toHaveAttribute("maxlength", "200");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Telemetry chat".length]);
    expect(container.querySelector("nav li")).toHaveAttribute("data-renaming", "true");
    expect(await axe(container)).toHaveNoViolations();

    await user.keyboard("  New   name {Enter}");
    expect(onRename).toHaveBeenCalledExactlyOnceWith("s1", "New name");
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("closes without a call when unchanged and disables Save when empty", async () => {
    const onRename = vi.fn();
    const { user, input } = await startRename(onRename);
    await user.clear(input);
    expect(screen.getByRole("button", { name: "Save title" })).toBeDisabled();
    await user.type(input, "Telemetry  chat{Enter}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onRename).not.toHaveBeenCalled();
  });

  it("discards on Cancel and Escape, keeps the editor on blur, and ignores Escape during IME input", async () => {
    const onRename = vi.fn();
    const { user, input } = await startRename(onRename);
    await user.type(input, "Draft");
    input.blur();
    expect(screen.getByRole("textbox")).toHaveValue("Telemetry chatDraft");

    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));

    await choose(user, "Telemetry chat", "Rename");
    expect(await screen.findByRole("textbox")).toHaveValue("Telemetry chat");
    await user.click(screen.getByRole("button", { name: "Cancel rename" }));
    await waitFor(() => expect(document.activeElement).toBe(menuButton("Telemetry chat")));
    expect(onRename).not.toHaveBeenCalled();
  });

  it("shows a busy state, keeps the draft on failure, and retries", async () => {
    const first = deferred();
    const onRename = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(undefined);
    const { user, input, container } = await startRename(onRename);
    await user.clear(input);
    await user.type(input, "Retry me");
    await user.click(screen.getByRole("button", { name: "Save title" }));

    expect(container.querySelector('[data-slot="session-rename"]')).toHaveAttribute("aria-busy", "true");
    expect(input).toHaveAttribute("readonly");
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("button", { name: "Save title" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel rename" })).toBeEnabled();

    first.reject(new Error("secret backend detail"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not rename. Try again.");
    expect(screen.queryByText(/secret backend/)).toBeNull();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveValue("Retry me");
    expect(await axe(container)).toHaveNoViolations();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(onRename).toHaveBeenCalledTimes(2);
  });

  it("treats a synchronous throw as a failure", async () => {
    const { user, input } = await startRename(() => { throw new Error("nope"); });
    await user.type(input, "!{Enter}");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ignores a save that settles after Cancel", async () => {
    const pending = deferred();
    const { user, input } = await startRename(() => pending.promise);
    await user.type(input, "!{Enter}");
    await user.click(screen.getByRole("button", { name: "Cancel rename" }));
    await choose(user, "Theme polish", "Rename");
    const second = await screen.findByRole("textbox", { name: "Rename Theme polish" });
    pending.reject(new Error("late"));
    await Promise.resolve();
    expect(second).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the editor, draft and focus across a refetch, and closes when the session disappears", async () => {
    const { user, input, setSessions } = await startRename(() => {});
    await user.type(input, " draft");
    setSessions(SESSIONS.map((session) => ({ ...session, messageCount: session.messageCount + 1 })).reverse());
    expect(screen.getByRole("textbox")).toBe(input);
    expect(input).toHaveValue("Telemetry chat draft");
    expect(screen.getByText("5 messages")).toBeInTheDocument();

    setSessions([SESSIONS[1]!]);
    expect(screen.queryByRole("textbox")).toBeNull();
    setSessions(SESSIONS);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("discards the draft when another session or New chat is chosen", async () => {
    const { user } = await startRename(() => {});
    await user.click(screen.getByRole("button", { name: "Theme polish" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    await choose(user, "Telemetry chat", "Rename");
    await screen.findByRole("textbox");
    await user.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
```

- [ ] **Step 3: Write the failing sidebar and type tests**

In `tests/ui/chat-sidebar.test.tsx`, import `waitFor` and `ChatSessionList`, then add inside `describe("ChatSidebar")`:

```tsx
  it("stays open when Escape closes a session menu or an inline rename", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(() => (
      <ChatSidebar open onClose={onClose}>
        <ChatSessionList
          sessions={[{ id: "s1", title: "First", updatedAt: 1, messageCount: 1 }]}
          onSelect={() => {}}
          onNew={() => {}}
          onRename={() => {}}
        />
      </ChatSidebar>
    ));
    const trigger = () => screen.getByRole("button", { name: "Actions for First" });

    await user.click(trigger());
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(trigger());
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const input = await screen.findByRole("textbox", { name: "Rename First" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
```

In `tests/ui/public-api.test.tsx`, add `ChatSessionAction`, `ChatSessionListProps` and `DropdownMenuContentProps` to the type import from `dist/ui`, add `ChatSessionSummary` to the type import from `dist/chat`, and add:

```tsx
  it("publishes the session action contract", () => {
    expectTypeOf<ChatSessionAction["onSelect"]>().parameters.toEqualTypeOf<[ChatSessionSummary]>();
    expectTypeOf<NonNullable<ChatSessionListProps["sessionActions"]>>()
      .returns.toEqualTypeOf<readonly ChatSessionAction[]>();
    expectTypeOf<DropdownMenuContentProps>().toHaveProperty("onCloseAutoFocus");
  });
```

- [ ] **Step 4: Update the matrix expectations**

In `tests/scripts/verification-matrix.test.ts`, remove `"src/ui/primitives/dropdown-menu.tsx"` from the "sends %s to its site preview" list and add after the `alert.tsx` row:

```ts
    ["src/ui/primitives/dropdown-menu.tsx", "V0 V1 V2 V3 V9", "chat", "chat"],
```

- [ ] **Step 5: Verify red**

Run: `npx vitest run --project ui tests/ui/chat-session-list.test.tsx tests/ui/chat-sidebar.test.tsx`

Expected: FAIL with `Unable to find an accessible element with the role "button" and name "Actions for Telemetry chat"`.

Run: `npx vitest run --project node tests/scripts/verification-matrix.test.ts`

Expected: FAIL for `dropdown-menu.tsx`.

- [ ] **Step 6: Add the primitive prop, export, and matrix rule**

In `DropdownMenuContentProps`:

```ts
  /**
   * Called after the menu has closed and unmounted, just before focus returns to the trigger.
   * To focus another element, do so in a microtask.
   */
  onCloseAutoFocus?: (event: Event) => void;
```

In `src/ui/index.ts`:

```ts
export {
  ChatSessionList,
  type ChatSessionAction,
  type ChatSessionListProps,
} from "./chat/chat-session-list.js";
```

In `scripts/lib/verification-matrix.mjs`, delete `"src/ui/primitives/dropdown-menu.tsx"` from the "UI without a Demo Surface" rule and add it to `SHARED_UI_ELSEWHERE.chat` after `alert.tsx`.

- [ ] **Step 7: Add the component props and helpers**

In `src/ui/chat/chat-session-list.tsx`, use these imports, keeping the existing `Button`, `Checkbox`, `IconButton`, `Skeleton` and `cn` imports:

```tsx
import {
  batch, createEffect, createMemo, createSignal, createUniqueId, For, Index, onCleanup, Show, type JSX,
} from "solid-js";
import {
  MAX_CHAT_SESSION_TITLE_CHARS,
  normalizeChatSessionTitle,
  type ChatSessionSummary,
} from "../../chat/index.js";
import {
  IconCheck, IconMessage, IconMoreVertical, IconPanelLeftClose, IconPanelLeftOpen, IconPlus, IconTrash, IconX,
} from "../icons.js";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "../primitives/dropdown-menu.js";
```

Add the `ChatSessionAction` interface exactly as in spec section 4.3.2, then these props after `onBulkDelete`:

```ts
  /**
   * Called with the normalized title when an inline rename is saved. A rejected promise or a
   * throw keeps the editor open with an error. Adds "Rename" to each session's actions menu.
   */
  onRename?: (id: string, title: string) => void | Promise<void>;
  /** Returns custom items for a session's actions menu, shown between "Rename" and "Delete". */
  sessionActions?: (session: ChatSessionSummary) => readonly ChatSessionAction[];
```

Add after `messageCountLabel`:

```tsx
/** True while an input method editor handles the key; 229 covers browsers without `isComposing`. */
function isComposing(e: KeyboardEvent): boolean {
  return e.isComposing || e.keyCode === 229;
}

/** Decorative pencil; local because the public icon catalog has no edit icon. */
function PencilIcon(): JSX.Element {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 20l1-4L16 5l3 3L8 19l-4 1Z" />
      <path d="M13.5 7.5l3 3" />
    </svg>
  );
}

/** Message count and formatted date of a session row. */
function SessionMeta(props: {
  id: string;
  session: ChatSessionSummary;
  formatDate?: ChatSessionListProps["formatDate"];
}): JSX.Element {
  const updated = createMemo(() => resolveSessionDate(props.session, props.formatDate));
  return (
    <span id={props.id} class="flex w-full items-center gap-1.5 truncate text-xs text-muted-foreground">
      <span class="shrink-0">{messageCountLabel(props.session.messageCount)}</span>
      <Show when={updated()}>
        {(info) => (
          <>
            <span aria-hidden="true">·</span>
            <Show when={info().iso} fallback={<span class="shrink-0 tabular-nums">{info().label}</span>}>
              {(iso) => <time datetime={iso()} class="shrink-0 tabular-nums">{info().label}</time>}
            </Show>
          </>
        )}
      </Show>
    </span>
  );
}
```

- [ ] **Step 8: Add the list state**

Add after the existing `pendingDeleteId` signal:

```tsx
  const [openMenuId, setOpenMenuId] = createSignal<string | null>(null);
  const [renamingId, setRenamingId] = createSignal<string | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  const [renameSaving, setRenameSaving] = createSignal(false);
  const [renameFailed, setRenameFailed] = createSignal(false);
  /** Invalidates a pending save once its editor closes. */
  let renameToken = 0;
  /** What the row of a closing menu does once the menu has unmounted. */
  let afterMenuClose: { id: string; run: () => void } | undefined;

  const sessionsById = createMemo(() => new Map(props.sessions.map((session) => [session.id, session])));
  const sessionIds = createMemo(() => props.sessions.map((session) => session.id));

  const closeRename = (): void => {
    renameToken += 1;
    batch(() => {
      setRenamingId(null);
      setRenameDraft("");
      setRenameSaving(false);
      setRenameFailed(false);
    });
  };

  const clearRowState = (): void => {
    afterMenuClose = undefined;
    batch(() => {
      setOpenMenuId(null);
      setPendingDeleteId(null);
      closeRename();
    });
  };

  const handleMenuOpenChange = (id: string, open: boolean): void => {
    if (open) {
      afterMenuClose = undefined;
      setOpenMenuId(id);
    } else {
      // A menu that closes late must not close the menu another row opened meanwhile.
      setOpenMenuId((current) => (current === id ? null : current));
    }
  };

  const runAfterMenuClose = (id: string): void => {
    if (afterMenuClose?.id !== id) {
      return;
    }
    const { run } = afterMenuClose;
    afterMenuClose = undefined;
    run();
  };

  onCleanup(() => {
    renameToken += 1;
  });
```

Replace the existing `pendingDeleteId` effect with:

```tsx
  createEffect(() => {
    const known = sessionsById();
    const isGone = (id: string | null): boolean => id !== null && !known.has(id);
    if (isCollapsed() || isGone(renamingId()) || isGone(pendingDeleteId())) {
      clearRowState();
    } else if (isGone(openMenuId())) {
      setOpenMenuId(null);
    }
  });

  // The menu is portaled, and an enclosing ChatSidebar listens on the document before Kobalte
  // does. Handle Escape in the capture phase so it closes only the menu.
  createEffect(() => {
    const id = openMenuId();
    if (id === null) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        handleMenuOpenChange(id, false);
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => document.removeEventListener("keydown", onKeyDown, true));
  });
```

Replace `setPendingDeleteId(null)` with `clearRowState()` in `enterSelectionMode` and in the header New chat handler.

- [ ] **Step 9: Rewrite the row**

Replace the `<For each={props.sessions}>` block with:

```tsx
<For each={sessionIds()}>
  {(id, index) => {
    let rowEl: HTMLLIElement | undefined;
    // A removed row keeps its last summary until it is disposed.
    const session = createMemo<ChatSessionSummary>(
      (previous) => sessionsById().get(id) ?? previous,
      sessionsById().get(id)!,
    );
    const actions = createMemo(() => props.sessionActions?.(session()) ?? []);
    const metaId = (): string => `${idPrefix}-meta-${index()}`;
    const isActive = (): boolean => id === props.activeId;
    const isSelected = (): boolean => selectedIds().has(id);
    const isConfirming = (): boolean =>
      !selectionMode() && Boolean(props.onDelete) && Boolean(props.confirmDelete) && pendingDeleteId() === id;
    const isRenaming = (): boolean => !selectionMode() && Boolean(props.onRename) && renamingId() === id;
    const isMenuOpen = (): boolean => openMenuId() === id;
    const hasMenu = (): boolean => Boolean(props.onRename) || actions().length > 0 || Boolean(props.onDelete);
    const canSave = (): boolean => !renameSaving() && normalizeChatSessionTitle(renameDraft()) !== null;

    // Runs in a microtask: Kobalte focuses the trigger right after `onCloseAutoFocus` returns.
    const focusSlot = (slot: "session-menu" | "session-delete-cancel" | "session-rename-input"): void => {
      queueMicrotask(() => {
        const target = rowEl?.isConnected
          ? rowEl.querySelector<HTMLElement>(`[data-slot="${slot}"]`)
          : null;
        target?.focus();
        if (target instanceof HTMLInputElement) {
          target.select();
        }
      });
    };
    const cancelConfirm = (): void => {
      setPendingDeleteId(null);
      focusSlot("session-menu");
    };
    const cancelRename = (): void => {
      closeRename();
      focusSlot("session-menu");
    };
    const beginRename = (): void => {
      clearRowState();
      batch(() => {
        setRenameDraft(session().title);
        setRenamingId(id);
      });
      focusSlot("session-rename-input");
    };
    const requestDelete = (): void => {
      if (!props.confirmDelete) {
        props.onDelete?.(id);
        return;
      }
      afterMenuClose = {
        id,
        run: () => {
          clearRowState();
          setPendingDeleteId(id);
          focusSlot("session-delete-cancel");
        },
      };
    };
    const submitRename = async (): Promise<void> => {
      const title = normalizeChatSessionTitle(renameDraft());
      if (title === null || renameSaving()) {
        return;
      }
      if (title === session().title) {
        cancelRename();
        return;
      }
      const token = ++renameToken;
      // Save is about to be disabled, which would drop its focus.
      rowEl?.querySelector<HTMLInputElement>('[data-slot="session-rename-input"]')?.focus();
      batch(() => {
        setRenameSaving(true);
        setRenameFailed(false);
      });
      try {
        await props.onRename?.(id, title);
      } catch {
        if (token === renameToken) {
          batch(() => {
            setRenameSaving(false);
            setRenameFailed(true);
          });
        }
        return;
      }
      if (token !== renameToken) {
        return;
      }
      const hadFocus = rowEl?.contains(document.activeElement) ?? false;
      closeRename();
      if (hadFocus) {
        focusSlot("session-menu");
      }
    };

    return (
      <li
        ref={(el) => {
          rowEl = el;
        }}
        data-active={!selectionMode() && isActive() ? "true" : undefined}
        data-selected={selectionMode() && isSelected() ? "true" : undefined}
        data-confirming={isConfirming() ? "true" : undefined}
        data-renaming={isRenaming() ? "true" : undefined}
        data-menu-open={isMenuOpen() ? "true" : undefined}
        on:keydown={(e) => {
          if (isRenaming()) {
            if (e.key === "Enter" && isComposing(e)) {
              e.preventDefault();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              if (!isComposing(e)) {
                e.preventDefault();
                cancelRename();
              }
            }
          } else if (e.key === "Escape" && isConfirming()) {
            e.preventDefault();
            e.stopPropagation();
            cancelConfirm();
          }
        }}
        class={cn(
          "group relative flex w-full items-center overflow-hidden rounded-lg border transition-colors",
          "border-border/60 bg-card text-foreground hover:border-border hover:bg-accent/60 hover:text-accent-foreground",
          "data-[active=true]:border-primary/40 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground data-[active=true]:shadow-xs",
          "data-[selected=true]:border-primary/50 data-[selected=true]:bg-primary/10 data-[selected=true]:text-foreground",
          "data-[confirming=true]:border-destructive/50",
          "has-[>[data-slot=session-select]:focus-visible]:ring-2 has-[>[data-slot=session-select]:focus-visible]:ring-ring",
        )}
      >
        <Show when={!selectionMode() && isActive()}>
          <span
            aria-hidden="true"
            class="pointer-events-none absolute inset-y-2 left-0 w-0.5 rounded-r bg-primary"
          />
        </Show>

        <Show
          when={selectionMode()}
          fallback={
            <Show
              when={isRenaming()}
              fallback={
                <button
                  type="button"
                  data-slot="session-select"
                  aria-label={session().title}
                  aria-describedby={metaId()}
                  aria-current={isActive() ? "true" : undefined}
                  onClick={() => {
                    clearRowState();
                    props.onSelect(id);
                  }}
                  class="flex w-full min-w-0 flex-col items-start gap-0.5 px-3 py-2.5 text-left focus-visible:outline-none"
                >
                  <span class="w-full truncate text-sm font-medium leading-snug">{session().title}</span>
                  <SessionMeta id={metaId()} session={session()} formatDate={props.formatDate} />
                </button>
              }
            >
              <form
                data-slot="session-rename"
                aria-busy={renameSaving() ? "true" : undefined}
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitRename();
                }}
                class="flex w-full min-w-0 flex-col items-start gap-0.5 px-3 py-2.5"
              >
                <span class="-my-0.5 flex h-6 w-full items-center gap-1">
                  <input
                    type="text"
                    data-slot="session-rename-input"
                    aria-label={`Rename ${session().title}`}
                    aria-describedby={metaId()}
                    aria-invalid={renameFailed() ? "true" : undefined}
                    autocomplete="off"
                    maxlength={MAX_CHAT_SESSION_TITLE_CHARS}
                    readOnly={renameSaving()}
                    value={renameDraft()}
                    onInput={(e) => {
                      setRenameDraft(e.currentTarget.value);
                      setRenameFailed(false);
                    }}
                    class="h-6 min-w-0 flex-1 rounded-sm bg-background px-1.5 text-sm font-medium text-foreground outline-none ring-1 ring-border focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:ring-destructive"
                  />
                  <IconButton type="submit" variant="ghost" size="xs" label="Save title" disabled={!canSave()}>
                    <IconCheck size={12} />
                  </IconButton>
                  <IconButton variant="ghost" size="xs" label="Cancel rename" onClick={cancelRename}>
                    <IconX size={12} />
                  </IconButton>
                </span>
                <Show
                  when={renameFailed()}
                  fallback={<SessionMeta id={metaId()} session={session()} formatDate={props.formatDate} />}
                >
                  <span id={metaId()} role="alert" class="w-full truncate text-xs text-destructive">
                    Could not rename. Try again.
                  </span>
                </Show>
              </form>
            </Show>
          }
        >
          <button
            type="button"
            role="checkbox"
            data-slot="session-select"
            aria-checked={isSelected()}
            aria-label={`Select ${session().title}`}
            aria-describedby={metaId()}
            onClick={() => toggleSelected(id)}
            class="flex w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              class={cn(
                "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-all duration-150 motion-reduce:transition-none",
                isSelected()
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-muted-foreground/45 bg-background",
              )}
            >
              <Show when={isSelected()}>
                <IconCheck size={11} class="stroke-[2.75]" />
              </Show>
            </span>
            <span class="flex min-w-0 flex-1 flex-col items-start gap-0.5">
              <span class="w-full truncate text-sm font-medium leading-snug">{session().title}</span>
              <SessionMeta id={metaId()} session={session()} formatDate={props.formatDate} />
            </span>
          </button>
        </Show>

        <Show when={hasMenu() && !selectionMode() && !isRenaming() && !isConfirming()}>
          <div
            class={cn(
              "pointer-events-auto absolute inset-y-0 right-0 flex items-center rounded-r-lg pl-6 pr-2",
              "bg-gradient-to-l from-card via-card/90 to-transparent",
              "group-hover:from-accent group-hover:via-accent/90",
              "group-data-[active=true]:from-accent group-data-[active=true]:via-accent/90",
              "transition-all duration-200 ease-out motion-reduce:transition-none",
              "[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:translate-x-1.5 [@media(hover:hover)]:opacity-0",
              "group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100",
              "group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:translate-x-0 group-has-[:focus-visible]:opacity-100",
              "group-data-[menu-open=true]:pointer-events-auto group-data-[menu-open=true]:translate-x-0 group-data-[menu-open=true]:opacity-100",
            )}
          >
            <DropdownMenu
              placement="bottom-end"
              open={isMenuOpen()}
              onOpenChange={(open) => handleMenuOpenChange(id, open)}
            >
              <DropdownMenuTrigger
                data-slot="session-menu"
                aria-label={`Actions for ${session().title}`}
                class="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[expanded]:bg-foreground/10 data-[expanded]:text-foreground [@media(pointer:fine)]:size-6"
              >
                <IconMoreVertical size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent onCloseAutoFocus={() => runAfterMenuClose(id)}>
                <Show when={props.onRename}>
                  <DropdownMenuItem
                    icon={<PencilIcon />}
                    onSelect={() => {
                      afterMenuClose = { id, run: beginRename };
                    }}
                  >
                    Rename
                  </DropdownMenuItem>
                </Show>
                <Index each={actions()}>
                  {(action) => (
                    <DropdownMenuItem
                      data-action={action().id}
                      icon={action().icon?.()}
                      disabled={action().disabled}
                      destructive={action().destructive}
                      onSelect={() => action().onSelect(session())}
                    >
                      {action().label}
                    </DropdownMenuItem>
                  )}
                </Index>
                <Show when={props.onDelete}>
                  <Show when={Boolean(props.onRename) || actions().length > 0}>
                    <DropdownMenuSeparator />
                  </Show>
                  <DropdownMenuItem destructive icon={<IconTrash size={14} />} onSelect={requestDelete}>
                    Delete
                  </DropdownMenuItem>
                </Show>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </Show>

        <Show when={isConfirming()}>
          <div class="absolute inset-0 z-10 flex items-center justify-between gap-2 rounded-lg bg-card/95 px-3 backdrop-blur-xs animate-[pelen-fade-in_150ms_var(--ease-out-expo)] motion-reduce:animate-none">
            <span
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 rounded-lg bg-destructive/10"
            />
            <span class="relative flex min-w-0 items-center gap-1.5 truncate text-xs font-medium text-destructive">
              <IconTrash size={13} class="shrink-0" />
              <span class="truncate">Delete chat?</span>
            </span>
            <div class="relative flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={`Confirm delete ${session().title}`}
                onClick={() => {
                  setPendingDeleteId(null);
                  props.onDelete?.(id);
                }}
                class="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-destructive px-2 text-xs font-medium text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <IconCheck size={12} />
                Delete
              </button>
              <IconButton
                variant="ghost"
                size="xs"
                data-slot="session-delete-cancel"
                label={`Cancel delete ${session().title}`}
                onClick={cancelConfirm}
              >
                <IconX size={12} />
              </IconButton>
            </div>
          </div>
        </Show>
      </li>
    );
  }}
</For>
```

Update the component TSDoc: replace "hover-revealed in-card delete (immediate or in-card confirmation overlay)" with "a three-dot actions menu with inline rename, custom actions and delete (immediate or confirmed in the card)". Add to its example:

```tsx
 *     onRename={(id, title) => console.log("rename", id, title)}
 *     sessionActions={(session) => [
 *       { id: "learn", label: "Learn from chat", onSelect: () => console.log("learn", session.id) },
 *     ]}
```

- [ ] **Step 10: Verify green**

Run: `npm run build && npx vitest run --project ui`

Expected: PASS, with no change to `tests/ui/__snapshots__/public-api.test.tsx.snap`.

Run: `npx vitest run --project node tests/scripts tests/boundaries.test.ts && npm run matrix:write -- --check && npm run typecheck && npm run lint && npm run docs:coverage -- --entry ui`

Expected: exit code 0.

- [ ] **Step 11: Commit**

```bash
git add src/ui tests/ui scripts/lib/verification-matrix.mjs tests/scripts/verification-matrix.test.ts
git commit -m "feat(ui): add session actions menu with inline rename and custom actions"
```

## Wave 2 checkpoint: merged T2 review

- [ ] Dispatch one `task-reviewer` on `<wave-2-base>..HEAD`.
- [ ] Focus: focus handoff after Kobalte's exit animation, late promise settlement, row identity across refetches, Escape isolation, unchanged bulk delete, 32 px touch target.
- [ ] Fix confirmed red findings and rerun Task 3 Step 10 before Wave 3.

---

# Wave 3: Demo, docs, and E2E

## Task 4: Demo persistence, rename wiring, and Markdown export

**Preserves:** the SQLite boundary. The store implements the public `ChatSessionStore` seam with no schema change.

**Files:**
- Create: `demo/src/lib/export-chat.ts`
- Modify: `demo/server/db/pelen-stores.ts:299-302`, `demo/src/views/ChatView.tsx`, `scripts/lib/verification-matrix.mjs:160`
- Test: `tests/integration/demo-stores.test.ts`

- [ ] **Step 1: Write the failing integration tests**

Import `createRedactor` from `"../../demo/server/security/redact.ts"` and add inside `describe("kit store seams")`:

```ts
  it("renames a chat per principal, redacts it, and keeps it across a reopen", async () => {
    type Ctx = { user: string };
    const storeOf = (db: Awaited<ReturnType<typeof openDatabase>>) =>
      createSqliteChatSessionStore<Ctx>(db, {
        principal: (ctx) => ctx.user,
        redactor: createRedactor({ DEMO_SECRET: "correct-horse-battery" }),
      });
    const alice = { user: "alice" };
    const { older, before } = await session(async (db) => {
      const store = storeOf(db);
      const older = (await store.create(alice)).id;
      await store.append(alice, older, [{ id: "m1", role: "user", content: "Derived", createdAt: 1 }]);
      await store.create(alice, { title: "Newer" });
      return { older, before: await store.list(alice) };
    });
    await session(async (db) => {
      const store = storeOf(db);
      expect(await store.rename!({ user: "bob" }, older, "Stolen")).toBe(false);
      expect(await store.rename!(alice, "missing", "Nope")).toBe(false);
      expect(await store.rename!(alice, older, "Plan correct-horse-battery")).toBe(true);
    });
    await session(async (db) => {
      const after = await storeOf(db).list(alice);
      expect(after.map(({ id, updatedAt }) => ({ id, updatedAt })))
        .toEqual(before.map(({ id, updatedAt }) => ({ id, updatedAt })));
      expect(after.find(({ id }) => id === older)?.title).toBe("Plan [redacted]");
    });
  });

  it("renames a row that an earlier version stored without a title", async () => {
    await session(() => undefined);
    const raw = new DatabaseSync(path);
    raw.prepare("INSERT INTO chat_sessions (id,principal,title,updatedAt) VALUES (?,?,NULL,?)").run("old", "", 5);
    raw.close();
    await session(async (db) => {
      const store = createSqliteChatSessionStore<undefined>(db);
      expect(await store.list(undefined)).toMatchObject([{ id: "old", title: "New chat" }]);
      expect(await store.rename!(undefined, "old", "Named")).toBe(true);
    });
    expect(await session((db) => createSqliteChatSessionStore<undefined>(db).list(undefined)))
      .toMatchObject([{ id: "old", title: "Named", updatedAt: 5 }]);
  });
```

- [ ] **Step 2: Verify red**

Run: `npm run build && npx vitest run --project integration`

Expected: FAIL with `store.rename is not a function` in the two new tests.

- [ ] **Step 3: Implement the store method**

Add after `delete` in `createSqliteChatSessionStore`:

```ts
    async rename(ctx, id, title) {
      return db
        .prepare("UPDATE chat_sessions SET title=? WHERE id=? AND principal=?")
        .run(redactor ? redactor.redact(title) : title, id, principal(ctx)).changes > 0;
    },
```

- [ ] **Step 4: Create the Markdown export**

Create `demo/src/lib/export-chat.ts`:

```ts
import type { UiMessage, UiMessagePart } from "@pelen/kit/chat";

function partToMarkdown(part: UiMessagePart): string {
  switch (part.type) {
    case "text":
      return part.text.trim();
    case "tool":
      return `> Tool: ${part.name}${part.summary ? ` (${part.summary})` : ""}`;
    case "media":
      return `[${part.title ?? part.alt ?? part.kind}](${part.url})`;
    default:
      // Reasoning and app-specific cards have no portable Markdown form.
      return "";
  }
}

export function chatToMarkdown(title: string, messages: readonly UiMessage[]): string {
  const turns = messages.map((message) => [
    `## ${message.role === "user" ? "You" : "Assistant"}`,
    ...message.parts.map(partToMarkdown).filter(Boolean),
    ...(message.attachments ?? []).map((file) => `- Attachment: ${file.name}`),
  ].join("\n\n"));
  return [`# ${title}`, ...turns].join("\n\n") + "\n";
}

export function markdownFilename(title: string): string {
  const slug = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "chat"}.md`;
}

export function downloadMarkdown(filename: string, markdown: string): void {
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
```

In `scripts/lib/verification-matrix.mjs`, change the chat view entry to `view("chat", ["views/ChatView.tsx", "lib/export-chat.ts"])`, because only that view imports the module.

- [ ] **Step 5: Wire the view**

In `demo/src/views/ChatView.tsx`, add `IconDownload` and `type ChatSessionAction` to the `@pelen/kit/ui` import and add:

```tsx
import type { ChatSessionSummary, UiMessage } from "@pelen/kit/chat";
import { chatToMarkdown, downloadMarkdown, markdownFilename } from "../lib/export-chat.ts";

type LoadedChat = NonNullable<Awaited<ReturnType<typeof trpc.chat.getSession.query>>>;

/** JSON omits undefined fields. ToolPart requires its args key even when absent. */
const toUiMessages = (messages: LoadedChat["messages"]): UiMessage[] => messages.map(message => ({
  ...message,
  parts: message.parts.map(part => part.type === "tool" ? { ...part, args: part.args } : part),
}));
```

In `select`, replace the inline mapping and its comment with `chat.loadSession(id, toUiMessages(session.messages));`.

Add after `removeMany`:

```tsx
  async function rename(id: string, title: string) {
    const result = await attempt(() => trpc.chat.renameSession.mutate({ id, title }));
    // The toast explains the failure; the throw keeps the inline editor open.
    if (!result) throw new Error("Rename failed");
    if (!result.renamed) toast({ title: "Chat no longer available", variant: "warning" });
    await refetch();
  }

  async function exportMarkdown({ id, title }: ChatSessionSummary) {
    const session = await attempt(() => trpc.chat.getSession.query({ id }));
    if (session === null) {
      toast({ title: "Chat no longer available", variant: "warning" });
      void refetch();
    } else if (session) {
      downloadMarkdown(markdownFilename(title), chatToMarkdown(title, toUiMessages(session.messages)));
    }
  }

  const sessionActions = (): readonly ChatSessionAction[] => [{
    id: "export-markdown",
    label: "Export as Markdown",
    icon: () => <IconDownload size={14} />,
    onSelect: session => void exportMarkdown(session),
  }];
```

Replace the `ChatSessionList` element:

```tsx
        <ChatSessionList class="min-h-0 flex-1" sessions={sessions() ?? []}
          activeId={chat.sessionId()} onSelect={select} onNew={newChat}
          onRename={rename} sessionActions={sessionActions}
          onDelete={remove} onBulkDelete={removeMany} confirmDelete
          loading={sessions.state === "pending" || selecting()} />
```

- [ ] **Step 6: Verify green**

Run: `npm run build && npx vitest run --project integration && npx vitest run --project node tests/scripts && npm --prefix demo run typecheck && npm run lint && npm run guard`

Expected: exit code 0.

- [ ] **Step 7: Commit**

```bash
git add demo/server/db/pelen-stores.ts demo/src scripts/lib/verification-matrix.mjs tests/integration/demo-stores.test.ts
git commit -m "feat(demo): rename chats and export them as Markdown"
```

## Task 5: Docs, preview, skills, and glossary

No red test step: the docs gates are the check.

**Files:**
- Modify: `site/content/components.json:349-350`, `site/src/registry/previews.tsx:586-613`, `site/content/chat.md:131-156`, `site/content/server.md:37`
- Modify: `skills/pelen-ui/SKILL.md:40`, `skills/pelen-chat/SKILL.md:149`, `GLOSSARY.md:305-309,385-389`
- Regenerate: `src/skills/data.ts`

- [ ] **Step 1: Update the component catalog**

In `site/content/components.json`, set the `ChatSessionList` description to:

```text
Full-width chat session cards with an active marker, a three-dot menu for inline rename, custom actions and confirmed delete, multi-select bulk deletion, configurable locale-aware date formatting, and loading skeletons.
```

In its `usage` string, insert this after the `onNew` line, JSON-escaped as `\n` and `\"`:

```tsx
      onRename={(id, title) => setSessions((all) => all.map((s) => (s.id === id ? { ...s, title } : s)))}
      sessionActions={(session) => [
        { id: "learn", label: "Learn from chat", onSelect: () => console.log("learn from", session.id) },
      ]}
```

- [ ] **Step 2: Update the preview**

In `Sessions` in `site/src/registry/previews.tsx`, add `const [status, setStatus] = createSignal("");`. Add these props before `onDelete`:

```tsx
        onRename={(id, title) => {
          setSessions(all => all.map(s => (s.id === id ? { ...s, title } : s)));
        }}
        sessionActions={(session) => [{
          id: "learn",
          label: "Learn from chat",
          onSelect: () => setStatus(`Learned from "${session.title}".`),
        }]}
```

Add after the `ChatSessionList` element, inside the wrapper:

```tsx
      <p role="status" class="min-h-8 border-t border-border px-3 py-2 text-xs text-muted-foreground">
        {status()}
      </p>
```

- [ ] **Step 3: Update the guides**

In `site/content/chat.md`:

- Line 131: list `renameSession(ctx, id, title)` after `getSession(ctx, id)`.
- Interface block: add `  rename?(ctx: Ctx, id: string, title: string): Promise<boolean>;` after `delete`.
- After the "`memorySessionStore()` is the in-memory default" paragraph, add:

```md
`rename` is optional. Implement it to set an explicit title without changing `updatedAt` or the list order; return `false` for an unknown or foreign session. Without it, rename requests answer `501`. Titles are normalized with `normalizeChatSessionTitle` (whitespace and control characters collapse to single spaces) and must have 1 to `MAX_CHAT_SESSION_TITLE_CHARS` (200) UTF-16 code units. Longer titles are rejected, never truncated.
```

- Handler paragraph: add `` `PATCH /:id` with a JSON body `{ title }` (`{ renamed: true }`) `` between `GET /:id` and `DELETE /:id`. Append: `` `PATCH` answers `400` for an invalid title, `404` for an unknown or foreign session, `413` above 8 KiB, `415` for a non-JSON body and `501` when the store has no `rename`. With cookie authentication, protect `PATCH` and `DELETE` against CSRF; `createPelenServer` does this with its Origin Guard. ``

In `site/content/server.md:37`, use:

```md
| GET, PATCH, DELETE | `/chat/sessions/:id` | Load a session, rename it (`{ title }`), or delete it and abort its active turn |
```

- [ ] **Step 4: Update the skills within their size limit**

In `skills/pelen-ui/SKILL.md:40`, replace the `ChatSessionList` parenthesis with:

```md
`ChatSessionList` (`onRename`, `sessionActions: (session) => ChatSessionAction[]`, `onDelete`, `onBulkDelete`, `confirmDelete`, `formatDate`)
```

In `skills/pelen-chat/SKILL.md:149`, append to the bullet:

```md
 Optional `ChatSessionStore.rename` backs `PATCH /chat/sessions/:id` (`{ title }`, 1-200 chars, else 501) and tRPC `renameSession`.
```

Run: `npm run skills:write && wc -c skills/pelen-ui/SKILL.md skills/pelen-chat/SKILL.md`

Expected: both files are below 12,000 bytes, and `src/skills/data.ts` is regenerated.

- [ ] **Step 5: Update the glossary**

In `GLOSSARY.md`:

- Chat Session Store: "for creating, loading, appending, truncating, listing, deleting, and optionally renaming Chat Sessions."
- Chat Sessions Handler: "exposing principal-scoped session listing, loading, renaming, and deletion".
- Add after the Chat Session Store entry:

```md
### Chat Session Action

An application-defined item (`ChatSessionAction`) in the actions menu of a `ChatSessionList` card, such as "Export as Markdown". It appears between the built-in Rename and Delete items.

_Considered_: Session command, menu slot.
```

- [ ] **Step 6: Verify**

Run: `npm run build && npm run docs:check && npm run docs:coverage && npx vitest run tests/site tests/skills && npm run site:build && npm run guard:bundle -- --bundle site/dist`

Expected: exit code 0.

- [ ] **Step 7: Commit**

```bash
git add site/content site/src/registry/previews.tsx skills src/skills/data.ts GLOSSARY.md
git commit -m "docs: document session rename and custom session actions"
```

## Task 6: Playwright journeys

**Files:**
- Modify: `tests/e2e/chat.e2e.ts:83-113`

Tasks 3 and 4 already provide the behavior, so the old delete journey is the red signal.

- [ ] **Step 1: Confirm the old journey is red**

Run: `npm run verify:demo -- --surface chat`

Expected: exit code 1. "hides prompt starters and deletes a conversation with inline confirmation" times out on the button `Delete Show my overdue tasks`. The bulk delete journey passes.

- [ ] **Step 2: Update the delete journey**

Change the fixture import to `import { expect, injectFailure, sendChat, test, type Page } from "./fixture.js";` only if the fixture exports `Page`. Otherwise add `import type { Page } from "@playwright/test";`. Also add `import { readFile } from "node:fs/promises";`, then add below `png`:

```ts
/** Opens the actions menu of a conversation and chooses an item. */
async function chooseAction(page: Page, title: string, action: string): Promise<void> {
  const conversations = page.getByRole("navigation", { name: "Conversations" });
  await conversations.locator("li", { has: page.getByRole("button", { name: title, exact: true }) }).hover();
  await conversations.getByRole("button", { name: `Actions for ${title}`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}
```

In the delete journey, replace both `card.hover()` plus delete click pairs with `await chooseAction(page, question, "Delete");`. After the first `data-confirming` assertion, add:

```ts
  await expect(card.getByRole("button", { name: `Cancel delete ${question}`, exact: true })).toBeFocused();
```

- [ ] **Step 3: Add the rename and export journey**

```ts
test("renames a conversation, keeps the title after a restart, and exports it", async ({ page, open, restart, checkA11y }) => {
  const renamed = "Launch checklist";
  const conversations = page.getByRole("navigation", { name: "Conversations" });
  await open("chat");
  await sendChat(page, question);

  await chooseAction(page, question, "Rename");
  const input = conversations.getByRole("textbox", { name: `Rename ${question}`, exact: true });
  await expect(input).toBeFocused();
  await checkA11y("chat");
  await input.press("Escape");
  await expect(conversations.getByRole("button", { name: question, exact: true })).toBeVisible();

  await chooseAction(page, question, "Rename");
  await input.fill(`  ${renamed}  `);
  await input.press("Enter");
  await expect(conversations.getByRole("button", { name: renamed, exact: true })).toBeVisible();
  await expect(conversations.getByRole("button", { name: `Actions for ${renamed}`, exact: true })).toBeFocused();

  await restart("chat");
  await expect(conversations.getByRole("button", { name: renamed, exact: true })).toBeVisible();

  const downloading = page.waitForEvent("download");
  await chooseAction(page, renamed, "Export as Markdown");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("launch-checklist.md");
  const markdown = await readFile(await download.path(), "utf8");
  expect(markdown).toContain(`# ${renamed}\n\n## You\n\n${question}`);
  expect(markdown).toContain("## Assistant");
});
```

- [ ] **Step 4: Verify green**

Run: `npm run typecheck && npm run lint && npx vitest run --project node tests/e2e-policy.test.ts`

Expected: exit code 0.

- [ ] **Step 5: Commit, then run the journeys on a clean tree**

```bash
git add tests/e2e/chat.e2e.ts
git commit -m "test(e2e): cover session rename, export and menu delete"
```

Run: `npm run verify:demo -- --surface chat`

Expected: exit code 0, and `manifest.json` records `dirty: false`. If a journey fails, fix it in a follow-up commit and rerun.

## Wave 3 checkpoint: merged T2 review

- [ ] Dispatch one `task-reviewer` on `<wave-3-base>..HEAD`.
- [ ] Focus: principal scoping and redaction in SQL, the editor surviving a refetch, export content, accurate docs, skill size limits.
- [ ] Fix confirmed red findings and rerun the affected task's verification commands.

---

# Final verification

The controller runs this after Wave 3 with the `pelen-verify` and `pelen-demo-e2e` skills loaded.

- [ ] **Step 1: Print the plan**

Run: `npm run verify:plan`

Expected: at least V0, V1, V2, V3, V5, V6 and V9 for the chat surface. Run every row it selects, and add V4 by hand if it is missing, because the menu handoff is motion.

- [ ] **Step 2: Run the full gates**

Run: `npm run guard && npm run lint && npm run typecheck && npm run test && npm run docs:check && npm run docs:coverage`

Expected: exit code 0. If V8 is selected, also run `npm run verify:package`.

- [ ] **Step 3: Write the motion spec**

Create the gitignored `demo/.verify/adhoc/session-actions.e2e.ts`:

```ts
import { expect, sendChat, settle, test } from "../../../tests/e2e/fixture.js";

test("shows the session menu, rename and delete handoffs", async ({ page, open }, testInfo) => {
  const title = "Show my overdue tasks";
  await open("chat");
  await sendChat(page, title);
  const list = page.getByRole("navigation", { name: "Conversations" });
  const trigger = list.getByRole("button", { name: `Actions for ${title}`, exact: true });
  const shot = async (name: string) => {
    await settle(page);
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  };

  await list.locator("li").first().hover();
  await shot("hover");
  await trigger.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await shot("menu");
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await expect(list.getByRole("textbox")).toBeFocused();
  await shot("rename");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(list.getByRole("button", { name: `Cancel delete ${title}`, exact: true })).toBeFocused();
  await shot("confirm");
});
```

- [ ] **Step 4: Capture V3 and V4 evidence**

Run: `npm run verify:demo -- --surface chat --shots --before`

Run: `npm run verify:demo -- --surface chat --adhoc demo/.verify/adhoc/session-actions.e2e.ts --record`

Expected: exit code 0 for both. Open every image and keyframe sheet, and check:
- Light and dark at 1280 and 390 px. At 390 px, open History and capture the list, because the default shot shows the thread.
- The trigger appears on hover without moving the title, and stays visible while the menu is open.
- Card height does not jump between normal, rename and error states.
- Focus lands in the input or on Cancel, with no flash on the trigger.
- Reduced motion removes the slide and fade.

- [ ] **Step 5: Publish and check**

Record each row in `demo/.verify/pr.md`, then run:

```bash
npm run verify:publish-media
npm run verify:check
npm run verify:publish-media -- --summary
```

Expected: `verify:check` exits 0 with no missing, stale or leftover evidence.

---

## Spec coverage

| Spec section | Task |
| --- | --- |
| 4.1 Title normalizer | 1 (C1) |
| 4.2.1 to 4.2.3 Store, memory store, engine | 1 |
| 4.2.4 to 4.2.6 HTTP, server feature, tRPC | 2 |
| 4.3 UI layer | 3 (C2, C3, C5, C7) |
| 4.4 Demo | 4 |
| 4.5 Docs, site, skills, glossary | 5 (C8) |
| 5 Unit and integration tests | 1 to 4 |
| 5 E2E and Verification Matrix | 6 and final verification |

## Known limits

- This plan was drafted read-only. None of its code or commands have been run.
- `ChatEngine.renameSession` is required, so code that hand-writes a `ChatEngine` object must add it. The only one found in this repository is the fake updated in Task 1.
- If the demo's refetch fails after a successful rename, the list shows empty until the next refetch. That is existing `attempt` behavior and is out of scope.