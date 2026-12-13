// Cross-process worker for the file cooldown store concurrency tests.
// Usage: node tests/ai/fixtures/cooldown-worker.mjs <storePath> <jsonCooldown>

const [storePath, jsonCooldown] = globalThis.process.argv.slice(2);

if (!storePath || !jsonCooldown) {
  throw new Error("usage: cooldown-worker.mjs <storePath> <jsonCooldown>");
}

const { fileCooldownStore } = await import("../../../dist/ai/fs/cooldowns/file.js");
const store = fileCooldownStore({ path: storePath, lockTimeoutMs: 5_000 });

await store.set(JSON.parse(jsonCooldown));
