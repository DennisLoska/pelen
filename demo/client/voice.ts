import type { ComposerVoice } from "pelen/ui";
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

export function createVoiceInput(onText: (text: string) => void): ComposerVoice {
  const [state, setState] = createSignal<ComposerVoice["state"]>("idle");
  const [elapsedMs, setElapsedMs] = createSignal(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  let transcription: ReturnType<typeof setTimeout> | undefined;
  let recognition: SpeechRecognizer | undefined;

  const finish = (): void => {
    clearInterval(timer);
    clearTimeout(transcription);
    timer = undefined;
    transcription = undefined;
    recognition = undefined;
    setState("idle");
  };

  const start = (): void => {
    setElapsedMs(0);
    setState("recording");
    const startedAt = Date.now();
    timer = setInterval(() => setElapsedMs(Date.now() - startedAt), 100);
    const speechWindow = window as SpeechWindow;
    const SpeechRecognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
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
        if (recognition === active) finish();
      };
      active.start();
    } catch {
      recognition = undefined; // The simulated controller remains available.
    }
  };

  const stop = (): void => {
    clearInterval(timer);
    setState("transcribing");
    if (recognition) {
      try { recognition.stop(); } catch { finish(); }
    } else {
      transcription = setTimeout(() => {
        onText("This is a simulated dictation from the pelen demo.");
        finish();
      }, 600);
    }
  };

  onCleanup(() => {
    const active = recognition;
    finish();
    if (active) {
      active.onresult = active.onend = active.onerror = null;
      try { active.abort(); } catch { /* Already ended. */ }
    }
  });

  return {
    get state() { return state(); },
    get elapsedMs() { return elapsedMs(); },
    onToggle: () => {
      if (state() === "idle") start();
      else if (state() === "recording") stop();
    },
  };
}
