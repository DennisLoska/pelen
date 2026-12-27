import { createMemo, createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import { transcribeChatAudio } from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { usePelenUi } from "../i18n/index.js";
import type { ComposerVoice } from "../chat/chat-composer.js";
import { createVoiceRecorder, type VoiceRecorderState } from "../chat/create-voice-recorder.js";
import {
  createBrowserSpeechRecognizer,
  defaultSpeechLanguage,
  type BrowserSpeechEnv,
  type BrowserSpeechRecognizer,
} from "./browser-speech.js";
import {
  createLocalWebGpuEngine,
  type LocalWebGpuEngine,
} from "./local-webgpu-engine.js";
import type {
  LocalVoiceModel,
  LocalVoiceRuntimeInfo,
  VoiceLevelState,
  VoiceMode,
  VoiceModeSupport,
  VoiceTranscriptionResult,
} from "./types.js";

/** Default `localStorage` key storing the per-device preferred voice mode. */
export const DEFAULT_VOICE_MODE_STORAGE_KEY = "pelen-voice-mode";

const ALL_MODES: readonly VoiceMode[] = ["browser", "provider", "local"];

function isVoiceMode(value: unknown): value is VoiceMode {
  return value === "browser" || value === "provider" || value === "local";
}

function readStoredMode(storageKey: string): VoiceMode | null {
  try {
    const storage =
      typeof globalThis !== "undefined" && "localStorage" in globalThis
        ? globalThis.localStorage
        : undefined;
    if (!storage || typeof storage.getItem !== "function") {
      return null;
    }
    const raw = storage.getItem(storageKey);
    return isVoiceMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredMode(storageKey: string, mode: VoiceMode): void {
  try {
    const storage =
      typeof globalThis !== "undefined" && "localStorage" in globalThis
        ? globalThis.localStorage
        : undefined;
    if (!storage || typeof storage.setItem !== "function") {
      return;
    }
    storage.setItem(storageKey, mode);
  } catch {
    // Ignore storage errors in private mode or blocked environments.
  }
}

function modeDisplayLabel(mode: VoiceMode): string {
  switch (mode) {
    case "browser":
      return "Browser Web Speech API";
    case "provider":
      return "Provider API";
    case "local":
      return "Local WebGPU / ONNX";
  }
}

/** Context passed to {@link VoiceControllerOptions.transcribeAudio}. */
export interface VoiceTranscribeAudioContext {
  /** Active BCP-47 language tag. */
  language: string;
  /** Abort signal triggered when the user cancels or switches modes. */
  signal: AbortSignal;
}

/** Options for {@link createVoiceController}. */
export interface VoiceControllerOptions {
  /**
   * Initial preferred mode when no persisted preference exists in `localStorage`.
   * @default "browser"
   */
  defaultMode?: VoiceMode;
  /**
   * Fallback preference order used when the requested mode is unsupported.
   * @default ["browser", "provider", "local"]
   */
  fallbackOrder?: readonly VoiceMode[];
  /**
   * `localStorage` key used to persist the device's selected voice mode.
   * @default "pelen-voice-mode"
   */
  storageKey?: string;
  /**
   * Whether to read and write the preferred mode from `localStorage`.
   * @default true
   */
  persistMode?: boolean;
  /**
   * Initial BCP-47 language tag.
   * @default undefined
   * Defaults to the browser locale via {@link defaultSpeechLanguage}.
   */
  language?: string;
  /** Number of waveform bars reported by `levels()`. @default 16 */
  barCount?: number;
  /**
   * Optional `MediaRecorder` MIME type hint for Provider API and Local WebGPU capture.
   * @default undefined
   */
  mimeType?: string;
  /** Prefer Chrome on-device SODA (`processLocally = true`) for Browser mode. @default false */
  processLocally?: boolean;
  /**
   * Whether to open a companion microphone stream for live `AnalyserNode` levels
   * while running Browser Web Speech recognition.
   * @default true
   */
  meterMicrophone?: boolean;
  /**
   * Injectable Provider API transcription callback for Option 2 (`"provider"` mode).
   * Takes precedence over `transcribeUrl`, `apiBase`, and {@link PelenApiProvider}.
   */
  transcribeAudio?: (
    blob: Blob,
    context: VoiceTranscribeAudioContext,
  ) => Promise<VoiceTranscriptionResult>;
  /**
   * Explicit server transcription endpoint URL (for example `"/api/chat/transcribe"`) used by
   * Option 2 when `transcribeAudio` is omitted.
   * @default undefined
   */
  transcribeUrl?: string;
  /**
   * API Base whose transcription endpoint (`POST {apiBase}/chat/transcribe`) is used by Option 2
   * when both `transcribeAudio` and `transcribeUrl` are omitted.
   * @default undefined
   * Uses the nearest {@link PelenApiProvider} when present; outside a provider, Option 2 stays unconfigured.
   */
  apiBase?: string;
  /**
   * Custom `fetch` implementation forwarded to {@link transcribeChatAudio} in Option 2.
   * @default undefined
   */
  fetch?: typeof fetch;
  /** Injectable local WebGPU/ONNX engine for Option 3 (`"local"` mode). @default undefined */
  localEngine?: LocalWebGpuEngine;
  /** Injectable browser environment forwarded to Browser Web Speech detection. @default undefined */
  browserEnv?: BrowserSpeechEnv;
  /** Optional custom `SpeechRecognition` factory override. @default undefined */
  createBrowserSpeech?: (options: {
    language: string;
    processLocally: boolean;
    barCount: number;
    meterMicrophone: boolean;
    env?: BrowserSpeechEnv;
    onTranscript: (text: string) => void;
    onError: (message: string, rawError?: unknown) => void;
  }) => BrowserSpeechRecognizer;
  /** Called whenever a final transcript is produced in any mode. */
  onTranscript?: (text: string, mode: VoiceMode) => void;
  /** Called whenever recording, recognition, or transcription fails. */
  onError?: (message: string, rawError?: unknown) => void;
}

/** Reactive unified voice controller unifying Browser, Provider API, and Local WebGPU modes. */
export interface VoiceController extends VoiceLevelState {
  /** Effective active mode (automatically falls back when `requestedMode()` is unsupported). */
  mode: Accessor<VoiceMode>;
  /** User-requested / persisted mode before any automatic fallback. */
  requestedMode: Accessor<VoiceMode>;
  /** Updates the preferred mode, cancels any active session, and persists to `localStorage`. */
  setMode(mode: VoiceMode): void;
  /** Human-readable fallback notice when `requestedMode()` differs from `mode()`, else `null`. */
  fallbackReason: Accessor<string | null>;
  /** Availability matrix across all three voice modes. */
  modeSupport: Accessor<Record<VoiceMode, VoiceModeSupport>>;
  /** Most recent transcript text across whichever mode ran. */
  transcript: Accessor<string>;
  /** Live partial transcript text (populated in `"browser"` mode). */
  interimTranscript: Accessor<string>;
  /** Current human-readable error message, or `null` when healthy. */
  error: Accessor<string | null>;
  /** Active BCP-47 language tag. */
  language: Accessor<string>;
  /** Updates the BCP-47 language tag for subsequent recordings. */
  setLanguage(language: string): void;
  /** Whether Chrome on-device SODA (`processLocally`) is requested in `"browser"` mode. */
  processLocally: Accessor<boolean>;
  /** Enables or disables Chrome on-device SODA (`processLocally`) in `"browser"` mode. */
  setProcessLocally(enabled: boolean): void;
  /** Currently selected local model ID for `"local"` (WebGPU/ONNX) mode. */
  localModelId: Accessor<string>;
  /** Selects a local ONNX catalog model ID or custom {@link LocalVoiceModel} for `"local"` mode. */
  setLocalModelId(model: string | LocalVoiceModel): void;
  /** Cached result from the latest local WebGPU/WASM runtime probe, or `null`. */
  localRuntime: Accessor<LocalVoiceRuntimeInfo | null>;
  /** Re-runs WebGPU/WASM runtime detection for Option 3 and updates `modeSupport()`. */
  refreshLocalRuntime(): Promise<LocalVoiceRuntimeInfo>;
  /** Underlying Browser Web Speech recognizer instance (Option 1). */
  readonly browserSpeech: BrowserSpeechRecognizer;
  /** Underlying Local WebGPU/ONNX engine instance (Option 3). */
  readonly localEngine: LocalWebGpuEngine;
  /** Starts recording or speech recognition using the effective `mode()`. */
  start(): Promise<void>;
  /** Stops recording, runs transcription if needed, and resolves with final text (or `null`). */
  stop(): Promise<string | null>;
  /** Cancels recording or in-flight transcription and resets timer/levels. */
  cancel(): void;
  /** Convenience toggle: starts when idle, stops when recording. */
  toggle(): Promise<void>;
}

/**
 * Creates a unified SolidJS reactive voice controller across all three modes:
 * `"browser"` (Web Speech API), `"provider"` (injectable `transcribeAudio` callback),
 * and `"local"` (in-browser WebGPU/ONNX engine).
 *
 * Persists the per-device preferred mode in `localStorage` (safely guarded for
 * SSR and private mode), automatically reports graceful fallback when a browser
 * lacks support for the requested mode, and exposes a reactive `composerVoice()`
 * adapter matching `<ChatComposer>`.
 *
 * @param options - Mode defaults, persistence key, transcription callback, and engine seams.
 * @returns A {@link VoiceController} instance.
 * @example
 * ```tsx
 * import { ChatComposer, createVoiceController } from "@pelen/kit/ui";
 *
 * function VoiceInput(props: { transcribe: (blob: Blob) => Promise<{ text: string }> }) {
 *   const voice = createVoiceController({
 *     transcribeAudio: async (blob) => props.transcribe(blob),
 *   });
 *   return <ChatComposer onSend={(text) => console.log(text)} voice={voice.composerVoice()} />;
 * }
 * ```
 */
export function createVoiceController(
  options: VoiceControllerOptions = {},
): VoiceController {
  const api = usePelenApi();
  const ui = usePelenUi();
  const storageKey = options.storageKey ?? DEFAULT_VOICE_MODE_STORAGE_KEY;
  const persistMode = options.persistMode ?? true;
  const fallbackOrder = options.fallbackOrder ?? ALL_MODES;
  const barCount = Math.max(1, Math.trunc(options.barCount ?? 16));
  const defaultMode: VoiceMode = options.defaultMode ?? "browser";

  const effectiveApiBase = options.apiBase ?? api?.apiBase;
  const resolvedTranscribeAudio:
    | ((blob: Blob, context: VoiceTranscribeAudioContext) => Promise<VoiceTranscriptionResult>)
    | undefined =
    typeof options.transcribeAudio === "function"
      ? options.transcribeAudio
      : options.transcribeUrl !== undefined || effectiveApiBase !== undefined
        ? async (blob, context) => {
            const result = await transcribeChatAudio(blob, {
              ...(options.transcribeUrl !== undefined
                ? { url: options.transcribeUrl }
                : { apiBase: effectiveApiBase }),
              language: context.language,
              signal: context.signal,
              ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
            });
            return {
              text: result.text,
              ...(result.language !== undefined ? { language: result.language } : {}),
            };
          }
        : undefined;

  const persisted = persistMode ? readStoredMode(storageKey) : null;
  const [requestedMode, setRequestedMode] = createSignal<VoiceMode>(persisted ?? defaultMode);
  const [language, setLanguageSignal] = createSignal(
    options.language?.trim() || defaultSpeechLanguage(options.browserEnv),
  );
  const [blobState, setBlobState] = createSignal<VoiceRecorderState>("idle");
  const [blobTranscript, setBlobTranscript] = createSignal("");
  const [blobError, setBlobError] = createSignal<string | null>(null);
  const [localRuntime, setLocalRuntime] = createSignal<LocalVoiceRuntimeInfo | null>(null);

  let disposed = false;
  let starting = false;
  let activeToken = 0;
  let activeAbort: AbortController | undefined;
  let latestStopTranscript: string | null = null;
  let activeSessionMode: VoiceMode | null = null;
  let pendingStop: Promise<string | null> | null = null;

  const localEngine = options.localEngine ?? createLocalWebGpuEngine();
  const [localModelId, setLocalModelIdSignal] = createSignal<string>(
    localEngine.getModel?.()?.id ?? "parakeet-tdt-0.6b-v2-int8",
  );

  const browserSpeech = (options.createBrowserSpeech ?? createBrowserSpeechRecognizer)({
    language: language(),
    processLocally: options.processLocally ?? false,
    barCount,
    meterMicrophone: options.meterMicrophone ?? true,
    ...(options.browserEnv ? { env: options.browserEnv } : {}),
    onTranscript: (text) => {
      if (!disposed) {
        options.onTranscript?.(text, "browser");
      }
    },
    onError: (message, rawError) => {
      if (!disposed) {
        options.onError?.(message, rawError);
      }
    },
  });

  const hasWasm =
    typeof WebAssembly === "object" && typeof WebAssembly.instantiate === "function";

  const modeSupport = createMemo<Record<VoiceMode, VoiceModeSupport>>(() => {
    const runtime = localRuntime();
    const localSupported = runtime
      ? runtime.executionProvider !== "none"
      : Boolean(options.localEngine) || hasWasm;
    const localReason = runtime
      ? runtime.statusMessage
      : localSupported
        ? undefined
        : "Neither WebGPU nor WebAssembly is available for local speech recognition.";

    return {
      browser: browserSpeech.support.supported
        ? { supported: true }
        : { supported: false, reason: browserSpeech.support.message },
      provider:
        typeof resolvedTranscribeAudio === "function"
          ? { supported: true }
          : { supported: false, reason: "Provider API transcription is not configured." },
      local: localSupported
        ? { supported: true }
        : {
            supported: false,
            ...(localReason ? { reason: localReason } : {}),
          },
    };
  });

  const resolvedMode = createMemo<{ effective: VoiceMode; fallbackReason: string | null }>(() => {
    const requested = requestedMode();
    const support = modeSupport();
    if (support[requested].supported) {
      return { effective: requested, fallbackReason: null };
    }
    const candidates = [
      ...fallbackOrder,
      ...ALL_MODES.filter((candidate) => !fallbackOrder.includes(candidate)),
    ];
    const fallback = candidates.find((candidate) => support[candidate].supported);
    const requestedReason = support[requested].reason ?? `${modeDisplayLabel(requested)} is unavailable.`;
    if (!fallback) {
      return {
        effective: requested,
        fallbackReason: requestedReason,
      };
    }
    return {
      effective: fallback,
      fallbackReason: `${requestedReason} Falling back to ${modeDisplayLabel(fallback)}.`,
    };
  });

  const mode: Accessor<VoiceMode> = () => resolvedMode().effective;
  const fallbackReason: Accessor<string | null> = () => resolvedMode().fallbackReason;

  const recorder = createVoiceRecorder({
    barCount,
    ...(options.mimeType ? { mimeType: options.mimeType } : {}),
    onAudio: async (blob) => {
      const targetMode = activeSessionMode ?? mode();
      const token = activeToken;
      const controller = new AbortController();
      activeAbort = controller;
      setBlobError(null);

      try {
        let result: VoiceTranscriptionResult;
        if (targetMode === "provider") {
          if (!resolvedTranscribeAudio) {
            throw new Error("Provider API transcription is not configured.");
          }
          result = await resolvedTranscribeAudio(blob, {
            language: language(),
            signal: controller.signal,
          });
        } else {
          result = await localEngine.transcribe(blob, {
            language: language(),
            signal: controller.signal,
          });
        }
        if (disposed || token !== activeToken || controller.signal.aborted) {
          return;
        }
        const text = result.text.trim();
        latestStopTranscript = text;
        setBlobTranscript(text);
        if (text.length > 0) {
          options.onTranscript?.(text, targetMode);
        }
      } catch (err) {
        if (disposed || token !== activeToken || controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof Error && err.message ? err.message : "Voice transcription failed.";
        setBlobError(message);
        options.onError?.(message, err);
      } finally {
        if (activeAbort === controller) {
          activeAbort = undefined;
        }
        if (token === activeToken) {
          activeSessionMode = null;
          setBlobState("idle");
        }
      }
    },
    onError: (err) => {
      if (disposed) {
        return;
      }
      activeSessionMode = null;
      setBlobState("idle");
      const message =
        err instanceof Error && err.message ? err.message : "Microphone recording failed.";
      setBlobError(message);
      options.onError?.(message, err);
    },
  });

  const refreshLocalRuntime = async (): Promise<LocalVoiceRuntimeInfo> => {
    const info = await localEngine.detectRuntime();
    if (!disposed) {
      setLocalRuntime(info);
    }
    return info;
  };

  const state: Accessor<VoiceRecorderState> = () => {
    const current = activeSessionMode ?? mode();
    if (current === "browser") {
      return browserSpeech.state();
    }
    const recState = recorder.state();
    return recState !== "idle" ? recState : blobState();
  };

  const elapsedMs: Accessor<number> = () =>
    (activeSessionMode ?? mode()) === "browser" ? browserSpeech.elapsedMs() : recorder.elapsedMs();

  const levels: Accessor<readonly number[]> = () =>
    (activeSessionMode ?? mode()) === "browser" ? browserSpeech.levels() : recorder.levels();

  const transcript: Accessor<string> = () =>
    mode() === "browser" ? browserSpeech.transcript() : blobTranscript();

  const interimTranscript: Accessor<string> = () =>
    mode() === "browser" ? browserSpeech.interimTranscript() : "";

  const error: Accessor<string | null> = () =>
    mode() === "browser" ? (browserSpeech.error() ?? blobError()) : blobError();

  const cancel = (): void => {
    activeToken += 1;
    starting = false;
    pendingStop = null;
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = undefined;
    }
    latestStopTranscript = null;
    activeSessionMode = null;
    browserSpeech.cancel();
    recorder.cancel();
    if (!disposed) {
      setBlobState("idle");
      setBlobError(null);
    }
  };

  const setMode = (nextMode: VoiceMode): void => {
    if (!isVoiceMode(nextMode)) {
      return;
    }
    if (starting || state() !== "idle") {
      cancel();
    } else {
      activeSessionMode = null;
    }
    setRequestedMode(nextMode);
    if (persistMode) {
      writeStoredMode(storageKey, nextMode);
    }
  };

  const setLanguage = (nextLang: string): void => {
    const trimmed = nextLang.trim() || defaultSpeechLanguage(options.browserEnv);
    setLanguageSignal(trimmed);
    browserSpeech.setLanguage(trimmed);
  };

  const processLocally: Accessor<boolean> = () => browserSpeech.processLocally();

  const setProcessLocally = (enabled: boolean): void => {
    browserSpeech.setProcessLocally(enabled);
  };

  const setLocalModelId = (model: string | LocalVoiceModel): void => {
    localEngine.setModel(model);
    setLocalModelIdSignal(
      localEngine.getModel?.()?.id ?? (typeof model === "string" ? model : model.id),
    );
  };

  const start = async (): Promise<void> => {
    if (disposed || starting || state() !== "idle") {
      return;
    }
    setBlobError(null);
    setBlobTranscript("");
    latestStopTranscript = null;

    const effective = mode();
    const support = modeSupport()[effective];
    if (!support.supported) {
      const message =
        support.reason ?? "No supported voice transcription mode is available in this browser.";
      setBlobError(message);
      options.onError?.(message);
      return;
    }

    starting = true;
    const token = ++activeToken;
    activeSessionMode = effective;

    try {
      if (effective === "browser") {
        await browserSpeech.start();
        if (token === activeToken && browserSpeech.state() === "idle") {
          activeSessionMode = null;
        }
        return;
      }

      await recorder.start();
      if (token === activeToken && recorder.state() === "idle") {
        activeSessionMode = null;
      }
    } finally {
      if (token === activeToken) {
        starting = false;
      }
    }
  };

  const stop = (): Promise<string | null> => {
    if (pendingStop !== null) {
      return pendingStop;
    }
    const token = activeToken;
    const current = activeSessionMode ?? mode();

    if (current === "browser") {
      let run: Promise<string | null> | null = null;
      let settled = false;
      run = (async () => {
        try {
          const text = await browserSpeech.stop();
          if (token === activeToken && activeSessionMode === "browser") {
            activeSessionMode = null;
          }
          return token === activeToken ? text : null;
        } finally {
          settled = true;
          if (run !== null && pendingStop === run) {
            pendingStop = null;
          }
        }
      })();
      if (!settled) {
        pendingStop = run;
      }
      return run;
    }

    if (recorder.state() !== "recording") {
      return Promise.resolve(latestStopTranscript);
    }

    latestStopTranscript = null;
    setBlobState("transcribing");
    let run: Promise<string | null> | null = null;
    let settled = false;
    run = (async () => {
      try {
        const blob = await recorder.stop();
        if (token !== activeToken) {
          return null;
        }
        if (blob === null) {
          activeSessionMode = null;
          setBlobState("idle");
          return null;
        }
        return latestStopTranscript;
      } finally {
        settled = true;
        if (run !== null && pendingStop === run) {
          pendingStop = null;
        }
      }
    })();
    if (!settled) {
      pendingStop = run;
    }
    return run;
  };

  const toggle = async (): Promise<void> => {
    if (state() === "recording") {
      await stop();
    } else if (state() === "idle") {
      await start();
    }
  };

  const modeShortLabel = (target: VoiceMode): string => {
    const messages = ui.messages().voice;
    switch (target) {
      case "browser":
        return messages.modeBrowserShort;
      case "provider":
        return messages.modeProviderShort;
      case "local":
        return messages.modeLocalShort;
    }
  };

  const composerVoice: Accessor<ComposerVoice> = () => {
    const active = activeSessionMode ?? mode();
    return {
      state: state(),
      elapsedMs: elapsedMs(),
      levels: levels(),
      interimTranscript: interimTranscript(),
      modeLabel: modeShortLabel(active),
      onToggle: () => {
        void toggle();
      },
      onCancel: cancel,
    };
  };

  if (getOwner()) {
    onCleanup(() => {
      disposed = true;
      cancel();
    });
  }

  return {
    mode,
    requestedMode,
    setMode,
    fallbackReason,
    modeSupport,
    state,
    elapsedMs,
    levels,
    transcript,
    interimTranscript,
    error,
    language,
    setLanguage,
    processLocally,
    setProcessLocally,
    localModelId,
    setLocalModelId,
    localRuntime,
    refreshLocalRuntime,
    browserSpeech,
    localEngine,
    start,
    stop,
    cancel,
    toggle,
    composerVoice,
  };
}
