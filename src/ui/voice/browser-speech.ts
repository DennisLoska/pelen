import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import type { ComposerVoice } from "../chat/chat-composer.js";
import type { VoiceRecorderState } from "../chat/create-voice-recorder.js";
import { createAudioLevelMeter } from "./audio-levels.js";
import type {
  BrowserSpeechSupport,
  MicrophonePermissionState,
  OnDeviceSpeechAvailability,
  VoiceBrowserFamily,
  VoiceLevelState,
} from "./types.js";

/** Quality tier accepted by Chrome's on-device `SpeechRecognition.available()` / `install()`. */
export type OnDeviceSpeechQuality = "command" | "dictation" | "conversation";

/** Minimal structural shape for a Web Speech API result alternative. */
export interface SpeechRecognitionAlternativeLike {
  /** Recognized text transcript. */
  readonly transcript: string;
  /** Optional confidence score in `[0, 1]`. */
  readonly confidence?: number;
}

/** Minimal structural shape for a Web Speech API result entry. */
export interface SpeechRecognitionResultLike {
  /** Whether this result is finalized. */
  readonly isFinal: boolean;
  /** Number of alternative transcripts. */
  readonly length: number;
  /** Alternative transcript by index. */
  readonly [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

/** Minimal structural shape for a Web Speech API `result` event. */
export interface SpeechRecognitionResultEventLike {
  /** Index of the first changed result entry. */
  readonly resultIndex: number;
  /** Cumulative result list for the session. */
  readonly results: {
    /** Number of result entries in the list. */
    readonly length: number;
    /** Result entry by index. */
    readonly [index: number]: SpeechRecognitionResultLike | undefined;
  };
}

/** Minimal structural shape for a Web Speech API `error` event. */
export interface SpeechRecognitionErrorEventLike {
  /** Error code string defined by the Web Speech specification. */
  readonly error: string;
  /** Optional human-readable error message from the browser. */
  readonly message?: string;
}

/** Minimal structural shape for a browser `SpeechRecognition` instance. */
export interface SpeechRecognitionInstanceLike {
  /** BCP-47 recognition language tag. */
  lang: string;
  /** Whether recognition continues across pauses. */
  continuous: boolean;
  /** Whether interim partial hypotheses are emitted. */
  interimResults: boolean;
  /** Maximum alternatives returned per result. */
  maxAlternatives?: number;
  /** Chrome on-device SODA flag forcing local recognition when supported. */
  processLocally?: boolean;
  /** Called with partial and final recognition results. */
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  /** Called when recognition encounters an error. */
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  /** Called when the recognition session ends. */
  onend: (() => void) | null;
  /** Called when recognition begins listening. */
  onstart?: (() => void) | null;
  /** Starts listening for speech input. */
  start(): void;
  /** Stops listening and finalizes buffered speech. */
  stop(): void;
  /** Immediately aborts listening and discards pending results. */
  abort(): void;
}

/** Constructor interface for standard and webkit-prefixed `SpeechRecognition`. */
export interface SpeechRecognitionConstructorLike {
  /** Creates a new recognition session instance. */
  new (): SpeechRecognitionInstanceLike;
  /** Prototype inspected for `processLocally` support. */
  readonly prototype?: object;
  /** Chrome on-device SODA availability check. */
  available?: (options: {
    langs: string[];
    processLocally?: boolean;
    quality?: OnDeviceSpeechQuality;
  }) => Promise<string>;
  /** Chrome on-device SODA language pack installer. */
  install?: (options: {
    langs: string[];
    processLocally?: boolean;
    quality?: OnDeviceSpeechQuality;
  }) => Promise<boolean | string>;
}

/** Injectable browser environment for capability detection and testing. */
export interface BrowserSpeechEnv {
  /** Global object supplying `SpeechRecognition` / `webkitSpeechRecognition`. */
  globalScope?: {
    /** Standard `SpeechRecognition` constructor when exposed. */
    SpeechRecognition?: SpeechRecognitionConstructorLike;
    /** Prefixed `webkitSpeechRecognition` constructor when exposed. */
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
    /** Whether the context is secure (`https:` or `localhost`). */
    isSecureContext?: boolean;
  };
  /** Navigator subset supplying user agent, language, permissions, and mediaDevices. */
  navigator?: {
    /** Browser user agent string. */
    userAgent?: string;
    /** Preferred browser BCP-47 language tag. */
    language?: string;
    /** Permissions API subset for microphone checks. */
    permissions?: {
      /** Queries the permission state for a named capability. */
      query(descriptor: { name: string }): Promise<{ state: string }>;
    };
    /** MediaDevices subset for microphone access requests. */
    mediaDevices?: {
      /** Requests a microphone `MediaStream`. */
      getUserMedia?(constraints: MediaStreamConstraints): Promise<MediaStream>;
    };
  };
}

/** Options for {@link checkOnDeviceSpeechAvailability} and {@link installOnDeviceSpeechPack}. */
export interface OnDeviceSpeechOptions {
  /** BCP-47 language tag to check or install. @default "en-US" */
  language?: string;
  /** On-device recognition quality tier. @default "dictation" */
  quality?: OnDeviceSpeechQuality;
  /** Injectable browser environment for tests. @default undefined */
  env?: BrowserSpeechEnv;
}

/** Result returned by {@link installOnDeviceSpeechPack}. */
export interface OnDeviceSpeechInstallResult {
  /** Whether the language pack is ready for local recognition. */
  ok: boolean;
  /** Resulting availability status. */
  status: OnDeviceSpeechAvailability;
  /** Human-readable explanation when installation is unavailable or fails. */
  message?: string;
}

/** Result returned by {@link requestMicrophonePermission}. */
export interface MicrophonePermissionResult {
  /** Whether microphone access was granted. */
  granted: boolean;
  /** Resulting normalized permission state. */
  state: MicrophonePermissionState;
  /** Human-readable error message when permission is denied or unavailable. */
  error?: string;
}

/** Options for {@link createBrowserSpeechRecognizer}. */
export interface BrowserSpeechRecognizerOptions {
  /**
   * Initial BCP-47 language tag.
   * @default undefined
   * Defaults to the browser locale via {@link defaultSpeechLanguage}.
   */
  language?: string;
  /** Whether to keep recognition running across short pauses. @default true */
  continuous?: boolean;
  /** Whether to emit interim hypotheses while speaking. @default true */
  interimResults?: boolean;
  /** Prefer Chrome on-device SODA processing when supported. @default false */
  processLocally?: boolean;
  /** Number of waveform bars generated by the companion level meter. @default 16 */
  barCount?: number;
  /**
   * Whether to open a companion `getUserMedia` stream for real `AnalyserNode` levels.
   * @default true
   * Falls back to simulated waveform bars if denied or unavailable.
   */
  meterMicrophone?: boolean;
  /** Injectable browser environment for hermetic unit tests. @default undefined */
  env?: BrowserSpeechEnv;
  /** Called whenever the combined finalized transcript updates. */
  onTranscript?: (transcript: string) => void;
  /** Called when speech recognition fails or is unavailable. */
  onError?: (message: string, rawError?: unknown) => void;
}

/** Reactive controller wrapping the Browser Web Speech API with live level metering. */
export interface BrowserSpeechRecognizer extends VoiceLevelState {
  /** Capability detection snapshot captured at creation. */
  readonly support: BrowserSpeechSupport;
  /** Finalized transcript text from the most recent or active session. */
  transcript: Accessor<string>;
  /** Unfinalized partial hypothesis during active recognition. */
  interimTranscript: Accessor<string>;
  /** Current human-readable error message, or `null` when healthy. */
  error: Accessor<string | null>;
  /** Active BCP-47 language tag. */
  language: Accessor<string>;
  /** Updates the BCP-47 language tag for subsequent sessions. */
  setLanguage(language: string): void;
  /** Whether Chrome on-device SODA (`processLocally`) is requested. */
  processLocally: Accessor<boolean>;
  /** Enables or disables Chrome on-device SODA (`processLocally`). */
  setProcessLocally(enabled: boolean): void;
  /** Starts speech recognition and live waveform metering. */
  start(): Promise<void>;
  /** Stops recognition and resolves with the finalized transcript. */
  stop(): Promise<string>;
  /** Immediately aborts recognition, resets timer/levels, and clears interim text. */
  cancel(): void;
  /** Convenience toggle: starts when idle, stops when recording. */
  toggle(): Promise<void>;
}

function resolveEnv(env?: BrowserSpeechEnv): {
  globalScope: NonNullable<BrowserSpeechEnv["globalScope"]>;
  nav: BrowserSpeechEnv["navigator"];
} {
  const globalScope =
    env?.globalScope ??
    (typeof globalThis !== "undefined"
      ? (globalThis as unknown as NonNullable<BrowserSpeechEnv["globalScope"]>)
      : {});
  const nav =
    env && "navigator" in env
      ? env.navigator
      : typeof navigator !== "undefined"
        ? (navigator as unknown as BrowserSpeechEnv["navigator"])
        : undefined;
  return { globalScope, nav };
}

function isHeadlessChromium(userAgent: string): boolean {
  // chrome-headless-shell exposes Blink's SpeechRecognition.available/install WebIDL
  // without binding media.mojom.OnDeviceSpeechRecognition, causing renderer IPC termination.
  return /headlesschrome/i.test(userAgent);
}

function detectBrowserFamily(userAgent: string): VoiceBrowserFamily {
  const ua = userAgent.toLowerCase();
  if (!ua) {
    return "other";
  }
  if (ua.includes("edg/") || ua.includes("edge/")) {
    return "edge";
  }
  if (ua.includes("firefox/") || ua.includes("fxios/")) {
    return "firefox";
  }
  if (ua.includes("crios/") || ua.includes("chrome/") || ua.includes("chromium/")) {
    return "chrome";
  }
  if (ua.includes("safari/")) {
    return "safari";
  }
  return "other";
}

function resolveConstructor(
  globalScope: NonNullable<BrowserSpeechEnv["globalScope"]>,
): { ctor?: SpeechRecognitionConstructorLike; engine: "standard" | "webkit" | "none" } {
  if (typeof globalScope.SpeechRecognition === "function") {
    return { ctor: globalScope.SpeechRecognition, engine: "standard" };
  }
  if (typeof globalScope.webkitSpeechRecognition === "function") {
    return { ctor: globalScope.webkitSpeechRecognition, engine: "webkit" };
  }
  return { engine: "none" };
}

/**
 * Resolves the default BCP-47 speech recognition language from the browser locale.
 *
 * @param env - Optional injectable browser environment for tests.
 * @returns A non-empty BCP-47 language tag, defaulting to `"en-US"`.
 * @example
 * ```ts
 * import { defaultSpeechLanguage } from "@pelen/kit/ui";
 *
 * const lang = defaultSpeechLanguage();
 * ```
 */
export function defaultSpeechLanguage(env?: BrowserSpeechEnv): string {
  const { nav } = resolveEnv(env);
  const raw = typeof nav?.language === "string" ? nav.language.trim() : "";
  return raw.length > 0 ? raw : "en-US";
}

/**
 * Detects cross-browser Web Speech API and Chrome on-device SODA capabilities
 * across Chrome, Edge, Safari, Firefox, and SSR environments without throwing.
 *
 * @param env - Optional injectable browser environment for tests.
 * @returns A {@link BrowserSpeechSupport} summary with user-facing messaging.
 * @example
 * ```ts
 * import { detectBrowserSpeechSupport } from "@pelen/kit/ui";
 *
 * const support = detectBrowserSpeechSupport();
 * if (!support.supported) console.log(support.message);
 * ```
 */
export function detectBrowserSpeechSupport(env?: BrowserSpeechEnv): BrowserSpeechSupport {
  const { globalScope, nav } = resolveEnv(env);
  const browser = detectBrowserFamily(nav?.userAgent ?? "");
  const noOnDevice = {
    supported: false,
    canInstall: false,
    processLocallySupported: false,
  };

  if (typeof window === "undefined" && !env?.globalScope && !(env && "navigator" in env)) {
    return {
      supported: false,
      engine: "none",
      browser: "other",
      reason: "ssr",
      message: "Browser speech recognition is unavailable during server rendering.",
      onDevice: noOnDevice,
    };
  }

  if (globalScope.isSecureContext === false) {
    return {
      supported: false,
      engine: "none",
      browser,
      reason: "insecure_context",
      message:
        "Browser speech recognition requires a secure HTTPS context (or localhost).",
      onDevice: noOnDevice,
    };
  }

  const { ctor, engine } = resolveConstructor(globalScope);
  if (!ctor) {
    if (browser === "firefox") {
      return {
        supported: false,
        engine: "none",
        browser,
        reason: "unsupported_browser",
        message:
          "Firefox does not enable the Web Speech recognition API by default. Use Provider API or Local WebGPU instead.",
        onDevice: noOnDevice,
      };
    }
    return {
      supported: false,
      engine: "none",
      browser,
      reason: "missing_api",
      message:
        "This browser does not expose the Web Speech recognition API. Use Provider API or Local WebGPU instead.",
      onDevice: noOnDevice,
    };
  }

  const headless = isHeadlessChromium(nav?.userAgent ?? "");
  const hasAvailable = !headless && typeof ctor.available === "function";
  const hasInstall = !headless && typeof ctor.install === "function";
  const protoHasProcessLocally =
    !headless &&
    ctor.prototype !== undefined &&
    typeof ctor.prototype === "object" &&
    ctor.prototype !== null &&
    "processLocally" in ctor.prototype;

  const onDevice = {
    supported: hasAvailable,
    canInstall: hasInstall,
    processLocallySupported: hasAvailable || protoHasProcessLocally,
  };

  const message = onDevice.supported
    ? "Browser speech recognition is available with optional on-device SODA processing."
    : engine === "webkit"
      ? "Browser speech recognition is available via the prefixed WebKit engine."
      : "Browser speech recognition is available.";

  return {
    supported: true,
    engine,
    browser,
    message,
    onDevice,
  };
}

function normalizeOnDeviceAvailability(raw: unknown): OnDeviceSpeechAvailability {
  if (raw === "available" || raw === "readily") {
    return "available";
  }
  if (raw === "downloadable" || raw === "after-download") {
    return "downloadable";
  }
  if (raw === "downloading") {
    return "downloading";
  }
  return "unavailable";
}

/**
 * Checks whether Chrome's on-device SODA speech pack is installed or downloadable
 * for the given language without throwing on unsupported or blocked browsers.
 *
 * @param options - Language tag, quality tier, and optional injectable environment.
 * @returns Resolves to the normalized {@link OnDeviceSpeechAvailability} state.
 * @example
 * ```ts
 * import { checkOnDeviceSpeechAvailability } from "@pelen/kit/ui";
 *
 * const status = await checkOnDeviceSpeechAvailability({ language: "en-US" });
 * ```
 */
export async function checkOnDeviceSpeechAvailability(
  options: OnDeviceSpeechOptions = {},
): Promise<OnDeviceSpeechAvailability> {
  const { globalScope, nav } = resolveEnv(options.env);
  if (isHeadlessChromium(nav?.userAgent ?? "")) {
    return "unavailable";
  }
  const { ctor } = resolveConstructor(globalScope);
  if (!ctor || typeof ctor.available !== "function") {
    return "unavailable";
  }
  const lang = options.language?.trim() || defaultSpeechLanguage({ globalScope, navigator: nav });
  try {
    const raw = await ctor.available({
      langs: [lang],
      processLocally: true,
      quality: options.quality ?? "dictation",
    });
    return normalizeOnDeviceAvailability(raw);
  } catch {
    return "unavailable";
  }
}

/**
 * Prompts Chrome to download and install an on-device SODA speech language pack
 * when `SpeechRecognition.install()` is exposed by the browser.
 *
 * @param options - Language tag, quality tier, and optional injectable environment.
 * @returns Resolves to an {@link OnDeviceSpeechInstallResult} describing the outcome.
 * @example
 * ```ts
 * import { installOnDeviceSpeechPack } from "@pelen/kit/ui";
 *
 * const result = await installOnDeviceSpeechPack({ language: "en-US" });
 * ```
 */
export async function installOnDeviceSpeechPack(
  options: OnDeviceSpeechOptions = {},
): Promise<OnDeviceSpeechInstallResult> {
  const { globalScope, nav } = resolveEnv(options.env);
  if (isHeadlessChromium(nav?.userAgent ?? "")) {
    return {
      ok: false,
      status: "unavailable",
      message: "On-device speech pack installation is not supported in this browser.",
    };
  }
  const { ctor } = resolveConstructor(globalScope);
  if (!ctor || typeof ctor.install !== "function") {
    return {
      ok: false,
      status: "unavailable",
      message: "On-device speech pack installation is not supported in this browser.",
    };
  }
  const lang = options.language?.trim() || defaultSpeechLanguage({ globalScope, navigator: nav });
  try {
    const installed = await ctor.install({
      langs: [lang],
      processLocally: true,
      quality: options.quality ?? "dictation",
    });
    if (installed === true || installed === "installed" || installed === "available") {
      return { ok: true, status: "available" };
    }
    return {
      ok: false,
      status: normalizeOnDeviceAvailability(installed),
      message: `On-device speech pack for "${lang}" could not be installed.`,
    };
  } catch (err) {
    return {
      ok: false,
      status: "unavailable",
      message:
        err instanceof Error && err.message
          ? err.message
          : "On-device speech pack installation was blocked or failed.",
    };
  }
}

/**
 * Queries microphone permission state safely across Chrome, Safari, and Firefox.
 *
 * @param env - Optional injectable browser environment for tests.
 * @returns Resolves to the normalized {@link MicrophonePermissionState}.
 * @example
 * ```ts
 * import { checkMicrophonePermission } from "@pelen/kit/ui";
 *
 * const perm = await checkMicrophonePermission();
 * ```
 */
export async function checkMicrophonePermission(
  env?: BrowserSpeechEnv,
): Promise<MicrophonePermissionState> {
  const { nav } = resolveEnv(env);
  if (!nav?.permissions || typeof nav.permissions.query !== "function") {
    return "unknown";
  }
  try {
    const status = await nav.permissions.query({ name: "microphone" });
    if (status?.state === "granted" || status?.state === "denied" || status?.state === "prompt") {
      return status.state;
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Requests microphone permission via `getUserMedia` and immediately releases
 * the acquired tracks so the microphone is not held open before recording starts.
 *
 * @param env - Optional injectable browser environment for tests.
 * @returns Resolves to a {@link MicrophonePermissionResult} describing grant or denial.
 * @example
 * ```ts
 * import { requestMicrophonePermission } from "@pelen/kit/ui";
 *
 * const perm = await requestMicrophonePermission();
 * ```
 */
export async function requestMicrophonePermission(
  env?: BrowserSpeechEnv,
): Promise<MicrophonePermissionResult> {
  const { nav } = resolveEnv(env);
  const getUserMedia = nav?.mediaDevices?.getUserMedia;
  if (typeof getUserMedia !== "function") {
    return {
      granted: false,
      state: "unknown",
      error: "Microphone access is unavailable in this browser or context.",
    };
  }
  try {
    const stream = await getUserMedia.call(nav!.mediaDevices, { audio: true });
    try {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors after permission check.
        }
      }
    } catch {
      // Ignore synthetic stream errors.
    }
    return { granted: true, state: "granted" };
  } catch (err) {
    const name = (err as { name?: string } | null | undefined)?.name;
    const denied = name === "NotAllowedError" || name === "PermissionDeniedError";
    return {
      granted: false,
      state: denied ? "denied" : "unknown",
      error: denied
        ? "Microphone permission was denied."
        : err instanceof Error && err.message
          ? err.message
          : "Unable to access the microphone.",
    };
  }
}

function mapSpeechErrorMessage(event: SpeechRecognitionErrorEventLike): string {
  switch (event.error) {
    case "not-allowed":
    case "service-not-allowed":
      return "Speech recognition permission was denied or blocked by browser policy.";
    case "no-speech":
      return "No speech was detected. Please try again.";
    case "audio-capture":
      return "No microphone was found or audio capture failed.";
    case "network":
      return "Network error during browser speech recognition.";
    case "language-not-supported":
      return "The selected language is not supported for browser speech recognition.";
    case "aborted":
      return "Speech recognition was aborted.";
    default:
      return event.message?.trim() || `Speech recognition error: ${event.error}.`;
  }
}

function joinTranscriptParts(finalText: string, interimText: string): string {
  const left = finalText.trim();
  const right = interimText.trim();
  if (!left) {
    return right;
  }
  if (!right) {
    return left;
  }
  return `${left} ${right}`;
}

/**
 * Creates a reactive SolidJS controller for the native Browser Web Speech API
 * with Chrome on-device SODA support and companion live audio-level metering.
 *
 * @param options - Language, local SODA mode, metering, and callback options.
 * @returns A {@link BrowserSpeechRecognizer} ready to drive `<ChatComposer>`.
 * @remarks Browser-only: safely reports unsupported status on Firefox, SSR, or
 * insecure contexts without throwing unhandled errors.
 * @example
 * ```tsx
 * import { ChatComposer, createBrowserSpeechRecognizer } from "@pelen/kit/ui";
 *
 * function DictationBox() {
 *   const speech = createBrowserSpeechRecognizer({ processLocally: true });
 *   return <ChatComposer onSend={(text) => console.log(text)} voice={speech.composerVoice()} />;
 * }
 * ```
 */
export function createBrowserSpeechRecognizer(
  options: BrowserSpeechRecognizerOptions = {},
): BrowserSpeechRecognizer {
  const { globalScope, nav } = resolveEnv(options.env);
  const support = detectBrowserSpeechSupport(options.env);
  const [state, setState] = createSignal<VoiceRecorderState>("idle");
  const [elapsedMs, setElapsedMs] = createSignal(0);
  const [levels, setLevels] = createSignal<readonly number[]>([]);
  const [transcript, setTranscript] = createSignal("");
  const [interimTranscript, setInterimTranscript] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [language, setLanguageSignal] = createSignal(
    options.language?.trim() || defaultSpeechLanguage(options.env),
  );
  const [processLocally, setProcessLocallySignal] = createSignal(options.processLocally ?? false);

  const meter = createAudioLevelMeter({
    barCount: options.barCount ?? 16,
    acquireMic: options.meterMicrophone ?? true,
    onLevels: (next) => setLevels(next),
    onElapsedMs: (next) => setElapsedMs(next),
  });

  let sessionToken = 0;
  let disposed = false;
  let recognition: SpeechRecognitionInstanceLike | undefined;
  let committedText = "";
  let resolvePendingStop: ((text: string) => void) | undefined;
  let pendingStop: Promise<string> | null = null;

  const finishSession = (token: number, nextError: string | null = null): void => {
    if (token !== sessionToken) {
      return;
    }
    sessionToken += 1;
    meter.stop();
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition = undefined;
    }
    const final = committedText.trim();
    const resolveStop = resolvePendingStop;
    resolvePendingStop = undefined;
    pendingStop = null;
    if (!disposed) {
      setTranscript(final);
      setInterimTranscript("");
      setState("idle");
      setElapsedMs(0);
      setLevels([]);
      if (nextError !== null) {
        setError(nextError);
      }
    }
    resolveStop?.(final);
  };

  const setLanguage = (next: string): void => {
    const trimmed = next.trim();
    setLanguageSignal(trimmed.length > 0 ? trimmed : defaultSpeechLanguage(options.env));
  };

  const setProcessLocally = (enabled: boolean): void => {
    setProcessLocallySignal(Boolean(enabled));
  };

  const start = async (): Promise<void> => {
    if (disposed || state() !== "idle") {
      return;
    }
    setError(null);
    setInterimTranscript("");
    setTranscript("");
    committedText = "";

    const { ctor } = resolveConstructor(globalScope);
    if (!support.supported || !ctor) {
      setError(support.message);
      options.onError?.(support.message);
      return;
    }

    const token = ++sessionToken;
    let instance: SpeechRecognitionInstanceLike;
    try {
      instance = new ctor();
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Could not initialize browser speech recognition.";
      finishSession(token, message);
      options.onError?.(message, err);
      return;
    }

    recognition = instance;
    instance.lang = language() || defaultSpeechLanguage({ globalScope, navigator: nav });
    instance.continuous = options.continuous ?? true;
    instance.interimResults = options.interimResults ?? true;
    if ("maxAlternatives" in instance) {
      instance.maxAlternatives = 1;
    }
    if (processLocally() && support.onDevice.processLocallySupported) {
      try {
        instance.processLocally = true;
      } catch {
        // Ignore browsers whose SpeechRecognition prototype rejects processLocally writes.
      }
    }

    instance.onresult = (event) => {
      if (disposed || token !== sessionToken) {
        return;
      }
      let nextInterim = "";
      let nextFinal = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result) {
          continue;
        }
        const piece = result[0]?.transcript ?? "";
        if (!piece) {
          continue;
        }
        if (result.isFinal) {
          nextFinal = joinTranscriptParts(nextFinal, piece);
        } else {
          nextInterim = joinTranscriptParts(nextInterim, piece);
        }
      }
      const prevCommitted = committedText;
      committedText = nextFinal;
      setInterimTranscript(nextInterim);
      const combined = joinTranscriptParts(committedText, nextInterim);
      setTranscript(combined);
      if (nextFinal.length > 0 && nextFinal !== prevCommitted) {
        options.onTranscript?.(nextFinal);
      }
    };

    instance.onerror = (event) => {
      if (disposed || token !== sessionToken) {
        return;
      }
      if (event.error === "aborted") {
        finishSession(token, null);
        return;
      }
      const message = mapSpeechErrorMessage(event);
      finishSession(token, message);
      options.onError?.(message, event);
    };

    instance.onend = () => {
      if (disposed || token !== sessionToken) {
        return;
      }
      finishSession(token, null);
    };

    setState("recording");
    void meter.start();
    try {
      instance.start();
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Failed to start browser speech recognition.";
      finishSession(token, message);
      options.onError?.(message, err);
    }
  };

  const stop = (): Promise<string> => {
    if (pendingStop !== null) {
      return pendingStop;
    }
    if (state() !== "recording" || !recognition) {
      return Promise.resolve(committedText.trim());
    }
    const token = sessionToken;
    const active = recognition;
    meter.stop();
    const run = new Promise<string>((resolve) => {
      let settled = false;
      // Guard against engines that omit `onend` after `stop()`; schedule before calling `active.stop()`.
      const fallbackTimer = setTimeout(() => {
        if (token === sessionToken) {
          finishSession(token, null);
        }
      }, 2_000);
      if (typeof fallbackTimer === "object" && fallbackTimer !== null && "unref" in fallbackTimer) {
        (fallbackTimer as { unref?: () => void }).unref?.();
      }
      const done = (text: string): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(fallbackTimer);
        resolve(text);
      };
      resolvePendingStop = done;
      if (!disposed) {
        setState("transcribing");
      }
      try {
        active.stop();
      } catch {
        finishSession(token, null);
        done(committedText.trim());
      }
    });
    if (token === sessionToken) {
      pendingStop = run;
    }
    return run;
  };

  const cancel = (): void => {
    const token = sessionToken;
    const active = recognition;
    committedText = "";
    if (active) {
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try {
        active.abort();
      } catch {
        // Ignore abort errors during teardown.
      }
    }
    finishSession(token, null);
    if (!disposed) {
      setTranscript("");
      setError(null);
    }
  };

  const toggle = async (): Promise<void> => {
    if (state() === "recording") {
      await stop();
    } else if (state() === "idle") {
      await start();
    }
  };

  const composerVoice: Accessor<ComposerVoice> = () => ({
    state: state(),
    elapsedMs: elapsedMs(),
    levels: levels(),
    onToggle: () => {
      void toggle();
    },
    onCancel: cancel,
  });

  if (getOwner()) {
    onCleanup(() => {
      disposed = true;
      cancel();
    });
  }

  return {
    support,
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
    start,
    stop,
    cancel,
    toggle,
    composerVoice,
  };
}
