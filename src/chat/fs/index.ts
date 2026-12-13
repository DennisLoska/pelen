/**
 * Host Entry Point `@pelen/kit/chat/fs` (Host Capability `fs`): atomic
 * filesystem-backed File Attachment Store. Runs on Node, Bun and Deno; never
 * import it from edge bundles.
 *
 * @packageDocumentation
 */
export { fileAttachmentStore } from "./file-attachment-store.js";
export type { FileAttachmentStoreOptions } from "./file-attachment-store.js";
