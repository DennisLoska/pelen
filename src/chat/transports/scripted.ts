import type {
  ChatEvent,
  ChatFinishReason,
  ChatRequest,
  ChatRouteInfo,
  ChatTransport,
  ChatUsage,
} from "../protocol.js";

export type ScriptStep = ChatEvent | { event: ChatEvent; delayMs?: number };

export interface ScriptedTransportOptions {
  script: ScriptStep[] | ((req: ChatRequest) => ScriptStep[]);
  speed?: number;
  seed?: number;
  defaultDelayMs?: number;
}

export interface ScriptedReplyOptions {
  sessionId?: string;
  messageId?: string;
  chunkSize?: number;
  statusPhase?: string;
  statusLabel?: string;
  reasoning?: string;
  route?: ChatRouteInfo;
  usage?: ChatUsage;
  finishReason?: ChatFinishReason;
  toolCall?: ScriptedToolCall;
}

export interface ScriptedToolCall {
  id: string;
  name: string;
  args: unknown;
  summary: string;
  ok?: boolean;
  result?: unknown;
}

let scriptedMessageCounter = 0;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(false);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function unpackStep(step: ScriptStep): { event: ChatEvent; delayMs?: number } {
  if ("event" in step) {
    return step;
  }
  return { event: step };
}

export function scriptedTransport(options: ScriptedTransportOptions): ChatTransport {
  const speed = options.speed ?? 1;
  const defaultDelayMs = options.defaultDelayMs ?? 30;

  return async function* (req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    if (signal.aborted) {
      yield { type: "aborted" };
      return;
    }

    const steps = typeof options.script === "function" ? options.script(req) : options.script;
    const rand = options.seed !== undefined ? mulberry32(options.seed) : undefined;
    const instant = speed === 0 || !Number.isFinite(speed) || speed < 0;

    for (const rawStep of steps) {
      if (signal.aborted) {
        yield { type: "aborted" };
        return;
      }

      const { event, delayMs } = unpackStep(rawStep);
      if (!instant) {
        const base = (delayMs ?? defaultDelayMs) / speed;
        const effective =
          rand !== undefined ? Math.max(0, Math.round(base * (0.8 + 0.4 * rand()))) : base;
        if (effective > 0) {
          const aborted = await waitWithAbort(effective, signal);
          if (aborted) {
            yield { type: "aborted" };
            return;
          }
        }
      }

      if (signal.aborted) {
        yield { type: "aborted" };
        return;
      }
      yield event;
    }
  };
}

export function scriptedReply(text: string, options: ScriptedReplyOptions = {}): ChatEvent[] {
  const sessionId = options.sessionId ?? "scripted-session";
  const messageId = options.messageId ?? `scripted-msg-${++scriptedMessageCounter}`;
  const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? 12));

  const events: ChatEvent[] = [
    { type: "session", sessionId, messageId },
    {
      type: "status",
      phase: options.statusPhase ?? "thinking",
      ...(options.statusLabel !== undefined ? { label: options.statusLabel } : {}),
    },
  ];

  if (options.reasoning !== undefined && options.reasoning.length > 0) {
    events.push({ type: "reasoning", text: options.reasoning });
  }

  const toolCall = options.toolCall;
  if (toolCall !== undefined) {
    events.push(
      { type: "tool_call", id: toolCall.id, name: toolCall.name, args: toolCall.args },
      {
        type: "tool_result",
        id: toolCall.id,
        ok: toolCall.ok ?? true,
        summary: toolCall.summary,
        ...(toolCall.result !== undefined ? { result: toolCall.result } : {}),
      },
    );
  }

  for (let i = 0; i < text.length; i += chunkSize) {
    events.push({ type: "delta", text: text.slice(i, i + chunkSize) });
  }

  events.push({
    type: "done",
    finishReason: options.finishReason ?? "stop",
    ...(options.route !== undefined ? { route: options.route } : {}),
    ...(options.usage !== undefined ? { usage: options.usage } : {}),
  });

  return events;
}
