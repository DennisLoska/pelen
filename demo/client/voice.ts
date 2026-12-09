import type { ComposerVoice } from "@pelen/kit/ui";
import { createSignal, onCleanup } from "solid-js";

interface SpeechRecognizer {
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognizer;
  webkitSpeechRecognition?: new () => SpeechRecognizer;
};

export interface VoiceController extends ComposerVoice {
  cancel(): void;
}

export function createVoiceInput(onText: (text: string) => void): VoiceController {
  const [state, setState] = createSignal<ComposerVoice["state"]>("idle");
  const [elapsedMs, setElapsedMs] = createSignal(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  let transcription: ReturnType<typeof setTimeout> | undefined;
  let recognition: SpeechRecognizer | undefined;

  const disposeRecognition = (active: SpeechRecognizer | undefined, abort = false): void => {
    if (!active) return;
    active.onresult = null;
    active.onend = null;
    active.onerror = null;
    if (abort) {
      try { active.abort(); } catch { /* Already ended. */ }
    }
  };

  const finish = (abortRecognition = false): void => {
    clearInterval(timer);
    clearTimeout(transcription);
    timer = undefined;
    transcription = undefined;
    const active = recognition;
    recognition = undefined;
    disposeRecognition(active, abortRecognition);
    setState("idle");
    setElapsedMs(0);
  };

  const start = (): void => {
    setElapsedMs(0);
    setState("recording");
    const startedAt = Date.now();
    timer = setInterval(() => setElapsedMs(Date.now() - startedAt), 100);
    const speechWindow = typeof window !== "undefined" ? (window as SpeechWindow) : undefined;
    const SpeechRecognition = speechWindow?.SpeechRecognition ?? speechWindow?.webkitSpeechRecognition;
    if (!SpeechRecognition) return;
    try {
      const active = new SpeechRecognition();
      recognition = active;
      active.onresult = event => {
        if (recognition !== active) return;
        const text = Array.from(event.results).map(result => result[0]?.transcript ?? "").join(" ").trim();
        if (text) onText(text);
      };
      active.onend = active.onerror = () => {
        if (recognition === active) finish(false);
      };
      active.start();
    } catch {
      const active = recognition;
      recognition = undefined;
      disposeRecognition(active, true); // The simulated controller remains available.
    }
  };

  const stop = (): void => {
    clearInterval(timer);
    timer = undefined;
    setState("transcribing");
    if (recognition) {
      try { recognition.stop(); } catch { finish(true); }
    } else {
      transcription = setTimeout(() => {
        finish(false);
        onText("This is a simulated dictation from the pelen demo.");
      }, 600);
    }
  };

  const cancel = (): void => finish(true);

  onCleanup(cancel);

  return {
    get state() { return state(); },
    get elapsedMs() { return elapsedMs(); },
    onToggle: () => {
      if (state() === "idle") start();
      else if (state() === "recording") stop();
    },
    cancel,
  };
}
