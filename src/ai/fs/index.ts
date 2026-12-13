/**
 * Host Entry Point `@pelen/kit/ai/fs` (Host Capability `fs`): filesystem-backed
 * cooldowns, Markdown prompt loaders and the OpenCode `auth.json` Credential
 * Source. Runs on Node, Bun and Deno; never import it from edge bundles.
 *
 * @packageDocumentation
 */
export { fileCooldownStore } from "./cooldowns/file.js";
export type { FileCooldownStoreOptions } from "./cooldowns/file.js";
export { loadPromptDir, loadPromptFile } from "./prompts.js";
export type { LoadPromptFileOptions } from "./prompts.js";
export { openCodeAuthFile } from "./opencode-auth.js";
export type { OpenCodeAuthFileOptions } from "./opencode-auth.js";
