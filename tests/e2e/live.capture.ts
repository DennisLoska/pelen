import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, sendChat, test } from "./fixture.js";

// Never assert on, attach or print the reply: it comes from a real provider.
test("gets one reply from the live provider", async ({ page, demo, open }) => {
  await open("chat");
  // Taken after opening, because seeding records usage of the local provider.
  const startedAt = Date.now();
  await sendChat(page, "Reply with the single word ready. Do not use any tools.", 1, { timeout: 90_000 }).catch(() => {
    // The original error carries a snapshot of the page, including any partial reply.
    throw new Error("The live provider did not finish a reply within 90 seconds");
  });

  const db = new DatabaseSync(demo.dbPath, { readOnly: true });
  const rows = db.prepare("SELECT provider, model FROM ai_usage WHERE timestamp >= ?").all(startedAt) as { provider: string; model: string }[];
  db.close();
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(3);
  // The demo silently falls back to its local provider, which must not count as a live reply.
  expect(rows.every((row) => row.provider === process.env.PELEN_VERIFY_LIVE)).toBe(true);
  writeFileSync(
    join(process.env.PELEN_VERIFY_RUN_DIR!, "live.json"),
    JSON.stringify({ provider: rows[0]!.provider, model: rows[0]!.model, requests: rows.length }),
  );
});
