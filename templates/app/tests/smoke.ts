import assert from "node:assert/strict";
import { CHAT_PROTOCOL_HEADER, CHAT_PROTOCOL_VERSION } from "@pelen/kit/chat";
import { createApp } from "../server/app.ts";

// Framework-free, in-process smoke test: no network, no API keys (Offline Mode).
const app = createApp({});
const base = "http://127.0.0.1:3000";
const chatHeaders = { "content-type": "application/json", [CHAT_PROTOCOL_HEADER]: String(CHAT_PROTOCOL_VERSION) };
const chatBody = JSON.stringify({ message: { content: "hello" } });

const health = await app.fetch(new Request(`${base}/api/health`));
assert.equal(health.status, 200);
const payload = (await health.json()) as { status: string; mode: string; features: string[] };
assert.equal(payload.status, "ok");
assert.equal(payload.mode, "offline");
assert.deepEqual(payload.features, ["chat", "sessions", "settings"]);

// Streaming chat + session persistence
const chat = await app.fetch(new Request(`${base}/api/chat`, { method: "POST", headers: chatHeaders, body: chatBody }));
assert.equal(chat.status, 200);
const events = (await chat.text())
  .split("\n")
  .filter((line) => line.startsWith("data: "))
  .map((line) => JSON.parse(line.slice("data: ".length)) as { type: string; text?: string; sessionId?: string });
assert.equal(events.at(-1)?.type, "done");
const reply = events.map((e) => (e.type === "delta" ? (e.text ?? "") : "")).join("");
assert.match(reply, /^No API key set/);
assert.match(reply, /You said: "hello"/);

const sessionId = events.find((e) => e.type === "session")?.sessionId;
assert.ok(sessionId, "chat stream should emit a session event");

const listSessions = await app.fetch(new Request(`${base}/api/chat/sessions`));
assert.equal(listSessions.status, 200);
const listed = (await listSessions.json()) as { sessions: Array<{ id: string }> };
assert.ok(listed.sessions.some((s) => s.id === sessionId));

const renameRes = await app.fetch(
  new Request(`${base}/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Greeting" }),
  }),
);
assert.equal(renameRes.status, 200);

const deleteRes = await app.fetch(
  new Request(`${base}/api/chat/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }),
);
assert.equal(deleteRes.status, 200);

// Attachment upload, read, chat reference, and delete
const png1x1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);
const uploadRes = await app.fetch(
  new Request(`${base}/api/chat/attachments`, {
    method: "POST",
    headers: {
      "content-type": "image/png",
      "x-pelen-filename": "pixel.png",
    },
    body: png1x1,
  }),
);
assert.equal(uploadRes.status, 201);
const uploaded = (await uploadRes.json()) as { id: string; name: string; mimeType: string; size: number; url: string };
assert.equal(uploaded.name, "pixel.png");
assert.equal(uploaded.mimeType, "image/png");

const readAtt = await app.fetch(new Request(`${base}${uploaded.url}`));
assert.equal(readAtt.status, 200);
assert.equal((await readAtt.arrayBuffer()).byteLength, png1x1.byteLength);

const chatWithAtt = await app.fetch(
  new Request(`${base}/api/chat`, {
    method: "POST",
    headers: chatHeaders,
    body: JSON.stringify({
      message: {
        content: "check this image",
        attachments: [uploaded],
      },
    }),
  }),
);
assert.equal(chatWithAtt.status, 200);
const attReply = (await chatWithAtt.text())
  .split("\n")
  .filter((line) => line.startsWith("data: "))
  .map((line) => JSON.parse(line.slice("data: ".length)) as { type: string; text?: string })
  .map((e) => (e.type === "delta" ? (e.text ?? "") : ""))
  .join("");
assert.match(attReply, /check this image/);

const deleteAtt = await app.fetch(new Request(`${base}${uploaded.url}`, { method: "DELETE" }));
assert.equal(deleteAtt.status, 204);

// AI settings + fallback ladder
const settingsRes = await app.fetch(new Request(`${base}/api/ai/settings`));
assert.equal(settingsRes.status, 200);
const settings = (await settingsRes.json()) as {
  effective: { provider: string; model: string } | null;
  ladderSettings?: { revision: string; deployment: Array<{ provider: string; model: string }> };
};
assert.equal(settings.effective?.provider, "offline");
assert.ok(settings.ladderSettings?.revision, "AI settings should expose ladderSettings");

const saveLadder = await app.fetch(
  new Request(`${base}/api/ai/settings/ladder`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      expectedRevision: settings.ladderSettings.revision,
      routes: settings.ladderSettings.deployment,
    }),
  }),
);
assert.equal(saveLadder.status, 200);

// Origin guard + protocol header checks
const crossOrigin = await app.fetch(
  new Request(`${base}/api/chat`, { method: "POST", headers: { ...chatHeaders, origin: "https://evil.example" }, body: chatBody }),
);
assert.equal(crossOrigin.status, 403);

const noProtocol = await app.fetch(
  new Request(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: chatBody }),
);
assert.equal(noProtocol.status, 400);

console.log("smoke: ok");
