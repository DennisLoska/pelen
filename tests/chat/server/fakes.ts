import type { Router } from "../../../src/ai/types.js";
import type { ChatModelTurn, RouterStreamAdapter, RouterStreamInput } from "../../../src/chat/server/router-adapter.js";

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

export { readChatEvents as readSSE } from "../../../src/testing/chat.js";
