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

const chat = await app.fetch(new Request(`${base}/api/chat`, { method: "POST", headers: chatHeaders, body: chatBody }));
assert.equal(chat.status, 200);
const events = (await chat.text())
  .split("\n")
  .filter((line) => line.startsWith("data: "))
  .map((line) => JSON.parse(line.slice("data: ".length)) as { type: string; text?: string });
assert.equal(events.at(-1)?.type, "done");
const reply = events.map((e) => (e.type === "delta" ? (e.text ?? "") : "")).join("");
assert.match(reply, /^No API key set/);
assert.match(reply, /You said: "hello"/);

const crossOrigin = await app.fetch(
  new Request(`${base}/api/chat`, { method: "POST", headers: { ...chatHeaders, origin: "https://evil.example" }, body: chatBody }),
);
assert.equal(crossOrigin.status, 403);

const noProtocol = await app.fetch(
  new Request(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: chatBody }),
);
assert.equal(noProtocol.status, 400);

console.log("smoke: ok");
