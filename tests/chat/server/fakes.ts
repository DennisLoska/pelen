import type { Router } from "../../../src/ai/types.js";
import type { ChatModelTurn, RouterStreamAdapter, RouterStreamInput } from "../../../src/chat/server/router-adapter.js";
import { createSSEParser, parseChatEvent } from "../../../src/chat/sse.js";
import type { ChatEvent } from "../../../src/chat/protocol.js";

export const fakeRouter = {} as unknown as Router;

export function fakeAdapter(turns: ChatModelTurn[] | ((i: number) => ChatModelTurn)): { adapter: RouterStreamAdapter; calls: RouterStreamInput[] } {
  const calls: RouterStreamInput[] = [];
  const adapter: RouterStreamAdapter = async (input) => {
    calls.push(input);
    const turn = typeof turns === "function" ? turns(calls.length - 1) : turns[Math.min(calls.length - 1, turns.length - 1)]!;
    for (const [callback, value] of [[input.onText, turn.text], [input.onReasoning, turn.reasoning]] as const) {
      for (let i = 0; i < value.length; i += 2) {
        if (input.signal.aborted) throw new DOMException("Aborted", "AbortError");
        callback(value.slice(i, i + 2));
      }
    }
    return turn;
  };
  return { adapter, calls };
}

export async function readSSE(res: Response): Promise<ChatEvent[]> {
  const parser = createSSEParser();
  const reader = res.body!.getReader();
  const events: ChatEvent[] = [];
  const consume = (chunk: Uint8Array) => {
    for (const frame of parser.push(chunk)) { const event = parseChatEvent(frame.data); if (event) events.push(event); }
  };
  while (true) { const result = await reader.read(); if (result.done) break; consume(result.value); }
  for (const frame of parser.flush()) { const event = parseChatEvent(frame.data); if (event) events.push(event); }
  return events;
}
