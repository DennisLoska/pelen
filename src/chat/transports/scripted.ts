import type {
  ChatEvent,
  ChatFinishReason,
  ChatRequest,
  ChatRouteInfo,
  ChatTransport,
  ChatUsage,
} from "../protocol.js";

/** One step of a Scripted Transport script: a Chat Event, optionally with its own delay. */
export type ScriptStep =
  | ChatEvent
  | {
      /** Chat Event to yield. */
      event: ChatEvent;
      /** Delay before this event in milliseconds, overriding `defaultDelayMs`. */
      delayMs?: number;
    };

/** Options for {@link scriptedTransport}. */
export interface ScriptedTransportOptions {
  /** Steps to replay, or a function that builds them from each request. */
  script: ScriptStep[] | ((req: ChatRequest) => ScriptStep[]);
  /**
   * Playback speed multiplier that divides every delay; `0`, negative or non-finite values replay instantly.
   * @default 1
   */
  speed?: number;
  /**
   * Seed for deterministic ±20% delay jitter.
   * @default undefined — delays are used exactly, without jitter.
   */
  seed?: number;
  /**
   * Delay before each step without its own `delayMs`, in milliseconds.
   * @default 30
   */
  defaultDelayMs?: number;
}

/** Options for {@link scriptedReply}. */
export interface ScriptedReplyOptions {
  /**
   * Chat Session ID of the `session` event.
   * @default "scripted-session"
   */
  sessionId?: string;
  /**
   * Assistant message ID of the `session` event.
   * @default undefined — a unique `scripted-msg-<n>` ID is generated per call.
   */
  messageId?: string;
  /**
   * Characters per `delta` event (floored, at least `1`).
   * @default 12
   */
  chunkSize?: number;
  /**
   * Phase of the initial `status` event.
   * @default "thinking"
   */
  statusPhase?: string;
  /**
   * Label of the initial `status` event.
   * @default undefined — the event has no label, so UIs show the phase.
   */
  statusLabel?: string;
  /**
   * Reasoning text emitted as one `reasoning` event before the answer.
   * @default undefined — no `reasoning` event is emitted.
   */
  reasoning?: string;
  /**
   * Route reported by the `done` event.
   * @default undefined — the `done` event carries no route.
   */
  route?: ChatRouteInfo;
  /**
   * Token usage reported by the `done` event.
   * @default undefined — the `done` event carries no usage.
   */
  usage?: ChatUsage;
  /**
   * Finish reason of the `done` event.
   * @default "stop"
   */
  finishReason?: ChatFinishReason;
  /**
   * Tool call emitted as a `tool_call` and `tool_result` pair before the answer.
   * @default undefined — no tool events are emitted.
   */
  toolCall?: ScriptedToolCall;
}

/** Tool call that {@link scriptedReply} turns into `tool_call` and `tool_result` events. */
export interface ScriptedToolCall {
  /** Tool call ID shared by both events. */
  id: string;
  /** Tool name. */
  name: string;
  /** JSON arguments of the `tool_call` event. */
  args: unknown;
  /** Human-readable outcome of the `tool_result` event. */
  summary: string;
  /** Whether the tool succeeded; defaults to `true`. */
  ok?: boolean;
  /** JSON result of the `tool_result` event. */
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

/**
 * Creates a Scripted Transport: a deterministic, server-free Chat Transport that replays timed Chat Events.
 *
 * @param options - Script and timing.
 * @returns A {@link ChatTransport} that replays the script for every request.
 * @remarks
 * Use it for tests, demos and interactive docs previews. Aborting the signal stops playback and
 * yields an `aborted` event. The script is replayed as given, so include a terminal `done`,
 * `aborted` or `error` event (as {@link scriptedReply} does).
 * @example
 * ```ts
 * import { scriptedReply, scriptedTransport, streamChat } from "@pelen/kit/chat";
 *
 * const transport = scriptedTransport({
 *   script: (req) => scriptedReply(`You said: ${req.message.content}`),
 *   speed: 2,
 *   seed: 42,
 * });
 *
 * for await (const event of streamChat(
 *   { message: { content: "Hello" } },
 *   { transport, signal: new AbortController().signal },
 * )) {
 *   console.log(event.type);
 * }
 * ```
 */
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

/**
 * Builds the Chat Events of one complete assistant turn that streams `text`.
 *
 * Emits `session`, `status`, an optional `reasoning` event, an optional `tool_call` and
 * `tool_result` pair, `text` split into `delta` chunks, and a final `done` event.
 *
 * @param text - Answer text to stream.
 * @param options - IDs, chunking and optional reasoning, tool call, route and usage.
 * @returns The ordered Chat Events, ready for {@link scriptedTransport}.
 * @example
 * ```ts
 * import { scriptedReply, scriptedTransport } from "@pelen/kit/chat";
 *
 * const transport = scriptedTransport({
 *   script: scriptedReply("The weather is sunny.", {
 *     statusLabel: "Checking the forecast…",
 *     toolCall: { id: "t1", name: "weather", args: { city: "Berlin" }, summary: "Sunny, 24 °C" },
 *     route: { provider: "openai", model: "gpt-6-luna" },
 *   }),
 * });
 * ```
 */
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
