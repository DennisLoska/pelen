// Shared canary for the Runtime consumers (edge, Bun, Deno): a fake key that
// must reach the canned OpenAI endpoint and never appear in any response body.

/** Fake key; consumers assert it never appears in any response body. */
export const CANARY_KEY = "sk-test-canary-runtime-smoke";
