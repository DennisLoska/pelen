import {
  MAX_CUSTOM_PARTS_PER_MESSAGE,
  parseCustomPart,
  type CustomChatEvent,
  type CustomPart,
} from "../custom-part.js";
import type { EmitCustomPart } from "./types.js";

/**
 * Creates a guarded emitter for {@link CustomPart} events scoped to an assistant turn.
 *
 * Validates each part with {@link parseCustomPart}, enforces per-message distinct ID capacity
 * and kind immutability per ID, flushes buffered text/reasoning before publishing so stream
 * order matches emission order, and re-checks openness after flushing.
 *
 * @param isOpen Predicate returning `true` while the turn or loop is still accepting events.
 * @param publish Sink that emits a validated {@link CustomChatEvent}.
 * @param flush Flushes any buffered display deltas prior to emitting the custom event.
 * @returns An {@link EmitCustomPart} callback returning `true` when accepted and published.
 */
export function createCustomPartEmitter(
  isOpen: () => boolean,
  publish: (event: CustomChatEvent) => void,
  flush: () => void,
): EmitCustomPart {
  const kinds = new Map<string, string>();

  return (part: CustomPart): boolean => {
    if (!isOpen()) {
      return false;
    }
    const parsed = parseCustomPart(part);
    if (parsed === null) {
      return false;
    }
    const existingKind = kinds.get(parsed.id);
    if (existingKind !== undefined && existingKind !== parsed.kind) {
      return false;
    }
    if (existingKind === undefined && kinds.size >= MAX_CUSTOM_PARTS_PER_MESSAGE) {
      return false;
    }
    flush();
    if (!isOpen()) {
      return false;
    }
    const existingAfterFlush = kinds.get(parsed.id);
    if (existingAfterFlush !== undefined && existingAfterFlush !== parsed.kind) {
      return false;
    }
    if (existingAfterFlush === undefined && kinds.size >= MAX_CUSTOM_PARTS_PER_MESSAGE) {
      return false;
    }
    kinds.set(parsed.id, parsed.kind);
    publish({ type: "custom", part: parsed });
    return true;
  };
}
