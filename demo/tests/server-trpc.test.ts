import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPromptTemplate } from "@pelen/kit/ai";
import { loadPromptFile } from "@pelen/kit/ai/fs";
import {
  CHAT_PROTOCOL_HEADER,
  CHAT_PROTOCOL_VERSION,
  createSSEParser,
  parseChatEvent,
  type AiModelOverride,
  type AiSettingsSnapshot,
  type ChatEvent,
  type ChatSessionSummary,
  type UiMessage,
} from "@pelen/kit/chat";
import type { SystemSnapshot } from "@pelen/kit/system";
import { describe, expect, it } from "vitest";
import { createApp } from "../server/app.js";

const demoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function readTrpcData<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as { result?: { data?: T } };
  expect(payload.result).toBeDefined();
  return payload.result!.data as T;
}

async function readChatSseEvents(response: Response): Promise<ChatEvent[]> {
  const parser = createSSEParser();
  const bodyText = await response.text();
  const messages = [...parser.push(bodyText), ...parser.flush()];
  const events: ChatEvent[] = [];
  for (const message of messages) {
    const parsed = parseChatEvent(message.data);
    if (parsed !== null) {
      events.push(parsed);
    }
  }
  return events;
}

function collectFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(fullPath));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

describe("demo Hono + tRPC v11 full-stack server", () => {
  it("serves GET /api/trpc/system.snapshot with cpu, memory, and disks", async () => {
    const app = createApp({});
    const response = await app.request("/api/trpc/system.snapshot");

    expect(response.status).toBe(200);
    const snapshot = await readTrpcData<SystemSnapshot>(response);
    expect(snapshot).toMatchObject({
      cpu: { usagePercent: expect.any(Number) },
      memory: { totalBytes: expect.any(Number) },
    });
    expect(Array.isArray(snapshot.disks)).toBe(true);
  });

  it("serves GET /api/trpc/aiSettings.get with providers, catalog, and effective", async () => {
    const app = createApp({});
    const response = await app.request("/api/trpc/aiSettings.get");

    expect(response.status).toBe(200);
    const settings = await readTrpcData<AiSettingsSnapshot>(response);
    expect(Array.isArray(settings.providers)).toBe(true);
    expect(Array.isArray(settings.catalog)).toBe(true);
    expect(settings.catalog.length).toBeGreaterThan(0);
    expect("effective" in settings).toBe(true);
  });

  it("edits, applies, and resets the fallback ladder across HTTP, tRPC, and chat without paid credentials", async () => {
    const app = createApp({});

    const readSettings = async (): Promise<AiSettingsSnapshot> => {
      const response = await app.request("/api/trpc/aiSettings.get");
      expect(response.status).toBe(200);
      return readTrpcData<AiSettingsSnapshot>(response);
    };

    const sendTurn = async (content: string): Promise<ChatEvent[]> => {
      const response = await app.request("/api/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
        },
        body: JSON.stringify({ message: { content } }),
      });
      expect(response.status).toBe(200);
      return readChatSseEvents(response);
    };

    const doneOf = (events: ChatEvent[]): Extract<ChatEvent, { type: "done" }> => {
      const done = events.find(
        (event): event is Extract<ChatEvent, { type: "done" }> => event.type === "done",
      );
      expect(done).toBeDefined();
      return done!;
    };

    const initial = await readSettings();
    expect(initial.ladderSettings).toBeDefined();
    const initialLadder = initial.ladderSettings!;
    expect(initialLadder.deployment.map(route => route.provider)).toEqual(["mock", "mock-backup"]);
    expect(initialLadder.deployment[0]?.model).toBe("pelen-mock-1");
    expect(initialLadder.saved).toBeNull();
    expect(initialLadder.invalid).toBe(false);

    const editedRoutes: AiModelOverride[] = [
      { provider: "mock", model: "pelen-mock-1" },
      { provider: "mock-backup", model: "pelen-mock-fast" },
    ];
    const saveResponse = await app.request("/api/ai/settings/ladder", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: initialLadder.revision, routes: editedRoutes }),
    });
    expect(saveResponse.status).toBe(200);
    const saved = (await saveResponse.json()) as AiSettingsSnapshot;
    expect(saved.ladderSettings?.saved).toEqual(editedRoutes);
    expect(saved.ladderSettings?.revision).not.toBe(initialLadder.revision);
    const savedRevision = saved.ladderSettings!.revision;

    const readBack = await readSettings();
    expect(readBack.ladderSettings?.revision).toBe(savedRevision);
    expect(readBack.ladderSettings?.saved).toEqual(editedRoutes);

    const fallbackEvents = await sendTurn("demo fallback");
    expect(fallbackEvents.some(event => event.type === "error")).toBe(false);
    expect(doneOf(fallbackEvents).route).toEqual({
      provider: "mock-backup",
      model: "pelen-mock-fast",
    });

    const resetResponse = await app.request("/api/trpc/aiSettings.ladder.save", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: savedRevision, routes: null }),
    });
    expect(resetResponse.status).toBe(200);
    const reset = await readTrpcData<AiSettingsSnapshot>(resetResponse);
    expect(reset.ladderSettings?.saved).toBeNull();
    expect(reset.ladderSettings?.revision).not.toBe(savedRevision);
    const resetRevision = reset.ladderSettings!.revision;

    const restResponse = await app.request("/api/ai/settings");
    expect(restResponse.status).toBe(200);
    const rest = (await restResponse.json()) as AiSettingsSnapshot;
    expect(rest.ladderSettings?.saved).toBeNull();
    expect(rest.ladderSettings?.revision).toBe(resetRevision);

    const normalEvents = await sendTurn("hello after reset");
    expect(normalEvents.some(event => event.type === "error")).toBe(false);
    expect(doneOf(normalEvents).route).toEqual({ provider: "mock", model: "pelen-mock-1" });
  }, 20_000);

  it("serves empty initial session lists via GET /api/trpc/chat.listSessions and GET /api/chat/sessions", async () => {
    const app = createApp({});

    const trpcRes = await app.request("/api/trpc/chat.listSessions");
    expect(trpcRes.status).toBe(200);
    const trpcSessions = await readTrpcData<ChatSessionSummary[]>(trpcRes);
    expect(trpcSessions).toEqual([]);

    const restRes = await app.request("/api/chat/sessions");
    expect(restRes.status).toBe(200);
    expect(await restRes.json()).toEqual({ sessions: [] });
  });

  it("serves GET /api/system with a JSON SystemSnapshot", async () => {
    const app = createApp({});
    const response = await app.request("/api/system");

    expect(response.status).toBe(200);
    const snapshot = (await response.json()) as SystemSnapshot;
    expect(typeof snapshot.timestamp).toBe("number");
    expect(typeof snapshot.platform).toBe("string");
    expect(typeof snapshot.uptimeSec).toBe("number");
    expect(typeof snapshot.cpu?.usagePercent).toBe("number");
    expect(typeof snapshot.memory?.totalBytes).toBe("number");
    expect(Array.isArray(snapshot.gpus)).toBe(true);
    expect(Array.isArray(snapshot.disks)).toBe(true);
  });

  it("streams rich mock chat events via POST /api/chat and supports session CRUD via REST and tRPC", async () => {
    const app = createApp({});
    const sendChat = async (content: string): Promise<{ sessionId: string; events: ChatEvent[] }> => {
      const response = await app.request("/api/chat", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION),
        },
        body: JSON.stringify({ message: { content } }),
      });

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");

      const events = await readChatSseEvents(response);
      const sessionEvent = events.find(
        (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
      );
      expect(sessionEvent).toBeDefined();
      expect(sessionEvent!.sessionId.length).toBeGreaterThan(0);
      expect(events.some((event) => event.type === "done")).toBe(true);
      return { sessionId: sessionEvent!.sessionId, events };
    };

    const firstTurn = await sendChat("Show me a code example and generated media asset");
    const deltaText = firstTurn.events
      .filter((event): event is Extract<ChatEvent, { type: "delta" }> => event.type === "delta")
      .map((event) => event.text)
      .join("");
    const hasCodeBlock = deltaText.includes("```");
    const hasMedia = firstTurn.events.some((event) => event.type === "media");
    const hasToolActivity = firstTurn.events.some(
      (event) =>
        event.type === "tool_call" &&
        typeof event.activityLabel === "string" &&
        event.activityLabel.trim().length > 0,
    );
    expect(hasCodeBlock || hasMedia || hasToolActivity).toBe(true);

    // REST session list & get
    const restListRes = await app.request("/api/chat/sessions");
    expect(restListRes.status).toBe(200);
    const restList = (await restListRes.json()) as { sessions: ChatSessionSummary[] };
    expect(restList.sessions.some((session) => session.id === firstTurn.sessionId)).toBe(true);

    const restGetRes = await app.request(
      `/api/chat/sessions/${encodeURIComponent(firstTurn.sessionId)}`,
    );
    expect(restGetRes.status).toBe(200);
    const restSession = (await restGetRes.json()) as { id: string; messages: UiMessage[] };
    expect(restSession.id).toBe(firstTurn.sessionId);
    expect(restSession.messages.length).toBeGreaterThanOrEqual(2);

    // tRPC session list & get
    const trpcListRes = await app.request("/api/trpc/chat.listSessions");
    expect(trpcListRes.status).toBe(200);
    const trpcList = await readTrpcData<ChatSessionSummary[]>(trpcListRes);
    expect(trpcList.some((session) => session.id === firstTurn.sessionId)).toBe(true);

    const trpcGetInput = encodeURIComponent(JSON.stringify({ id: firstTurn.sessionId }));
    const trpcGetRes = await app.request(`/api/trpc/chat.getSession?input=${trpcGetInput}`);
    expect(trpcGetRes.status).toBe(200);
    const trpcSession = await readTrpcData<{ id: string; messages: UiMessage[] } | null>(trpcGetRes);
    expect(trpcSession).not.toBeNull();
    expect(trpcSession?.id).toBe(firstTurn.sessionId);
    expect(trpcSession?.messages.length).toBeGreaterThanOrEqual(2);

    // REST delete
    const restDeleteRes = await app.request(
      `/api/chat/sessions/${encodeURIComponent(firstTurn.sessionId)}`,
      { method: "DELETE" },
    );
    expect(restDeleteRes.status).toBe(200);
    expect(await restDeleteRes.json()).toEqual({ deleted: true });

    const restGetAfterDelete = await app.request(
      `/api/chat/sessions/${encodeURIComponent(firstTurn.sessionId)}`,
    );
    expect(restGetAfterDelete.status).toBe(404);

    // Second session deleted via tRPC chat.deleteSession
    const secondTurn = await sendChat("Check telemetry and demo status");
    const trpcDeleteRes = await app.request("/api/trpc/chat.deleteSession", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: secondTurn.sessionId }),
    });
    expect(trpcDeleteRes.status).toBe(200);
    const trpcDeleteData = await readTrpcData<{ deleted: boolean }>(trpcDeleteRes);
    expect(trpcDeleteData).toEqual({ deleted: true });

    const trpcGetAfterDeleteInput = encodeURIComponent(JSON.stringify({ id: secondTurn.sessionId }));
    const trpcGetAfterDelete = await app.request(
      `/api/trpc/chat.getSession?input=${trpcGetAfterDeleteInput}`,
    );
    expect(trpcGetAfterDelete.status).toBe(200);
    expect(await readTrpcData<{ id: string; messages: UiMessage[] } | null>(trpcGetAfterDelete)).toBeNull();
  });

  it("enforces CSRF origin checks on mutating /api/trpc/* POST and /api/chat/sessions/* DELETE requests", async () => {
    const app = createApp({});

    const trpcCrossOrigin = await app.request("http://localhost:5173/api/trpc/chat.deleteSession", {
      method: "POST",
      headers: {
        host: "localhost:5173",
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ id: "sess-1" }),
    });
    expect(trpcCrossOrigin.status).toBe(403);
    expect(await trpcCrossOrigin.json()).toMatchObject({
      error: { code: "unauthorized" },
    });

    const sessionsCrossOrigin = await app.request("http://localhost:5173/api/chat/sessions/sess-1", {
      method: "DELETE",
      headers: {
        host: "localhost:5173",
        origin: "https://evil.example",
      },
    });
    expect(sessionsCrossOrigin.status).toBe(403);
    expect(await sessionsCrossOrigin.json()).toMatchObject({
      error: { code: "unauthorized" },
    });

    const sessionsCollectionCrossOrigin = await app.request("http://localhost:5173/api/chat/sessions", {
      method: "DELETE",
      headers: {
        host: "localhost:5173",
        origin: "https://evil.example",
      },
    });
    expect(sessionsCollectionCrossOrigin.status).toBe(405);
    expect(sessionsCollectionCrossOrigin.headers.get("allow")).toBe("GET");

    const trpcSameOrigin = await app.request("http://localhost:5173/api/trpc/chat.deleteSession", {
      method: "POST",
      headers: {
        host: "localhost:5173",
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      body: JSON.stringify({ id: "sess-missing" }),
    });
    expect(trpcSameOrigin.status).toBe(200);
  });

  it("rejects non-JSON Content-Type on mutating /api/trpc/* POST requests with 415", async () => {
    const app = createApp({});

    const invalidHeaders: Record<string, string>[] = [
      { "content-type": "multipart/form-data; boundary=----pelen" },
      { "content-type": "text/plain" },
      { "content-type": "application/octet-stream" },
      {},
    ];
    for (const headers of invalidHeaders) {
      const response = await app.request("/api/trpc/aiSettings.resetOverride", {
        method: "POST",
        headers,
        body: "{}",
      });
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({
        error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false },
      });
    }

    const validJson = await app.request("/api/trpc/aiSettings.resetOverride", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(validJson.status).toBe(200);
  });
});

describe("demo prompt template", () => {
  it("loads demo/server/prompts/assistant.md via loadPromptFile and renders appName and liveMode", async () => {
    const promptPath = join(demoRoot, "server", "prompts", "assistant.md");
    const template = await loadPromptFile(promptPath, { baseDir: dirname(promptPath) });

    expect(typeof template.meta.name).toBe("string");
    expect(String(template.meta.name).trim().length).toBeGreaterThan(0);
    expect(template.body.trim().length).toBeGreaterThan(0);

    const renderedLive = renderPromptTemplate(
      template.body,
      { appName: "pelen Demo", liveMode: true },
      { strict: true },
    );
    const renderedMock = renderPromptTemplate(
      template.body,
      { appName: "pelen Demo", liveMode: false },
      { strict: true },
    );

    expect(renderedLive).toContain("pelen Demo");
    expect(renderedMock).toContain("pelen Demo");
    expect(renderedLive).not.toContain("{{");
    expect(renderedMock).not.toContain("{{");
    expect(renderedLive).not.toBe(renderedMock);
  });
});

describe("demo public-specifier dogfooding and navigation wiring", () => {
  it("keeps demo/client and demo/server free of ../src/ imports and kerf references", () => {
    for (const dirName of ["client", "server"] as const) {
      const dirPath = join(demoRoot, dirName);
      const files = collectFiles(dirPath);
      expect(files.length).toBeGreaterThan(0);
      for (const filePath of files) {
        const source = readFileSync(filePath, "utf8");
        const label = relative(demoRoot, filePath);
        expect(source, `${label} must not import ../src/`).not.toMatch(/["'](?:\.\.\/)+src(?:\/|["'])/);
        expect(source, `${label} must not reference kerf`).not.toMatch(/\bkerf\b/i);
      }
    }
  });

  it("wires /assets, /telemetry, /operations, /icons routes and <SystemStatusStrip in demo/client/app.tsx", () => {
    const appSource = readFileSync(join(demoRoot, "client", "app.tsx"), "utf8");

    expect(appSource).toContain("/assets");
    expect(appSource).toContain("/telemetry");
    expect(appSource).toContain("/operations");
    expect(appSource).toContain("/icons");
    expect(appSource).toContain("<SystemStatusStrip");
  });
});
