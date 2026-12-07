import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVoiceInput } from "../client/voice.js";

interface MockSpeechRecognizer {
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

describe("createVoiceInput", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("cancels simulated dictation mid-recording and mid-transcribing without invoking onText", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {});
    const onText = vi.fn();

    createRoot((dispose) => {
      const voice = createVoiceInput(onText);

      // Cancel mid-recording
      voice.onToggle();
      expect(voice.state).toBe("recording");
      vi.advanceTimersByTime(250);
      expect(voice.elapsedMs).toBeGreaterThanOrEqual(200);

      voice.cancel();
      expect(voice.state).toBe("idle");
      expect(voice.elapsedMs).toBe(0);
      vi.advanceTimersByTime(1_000);
      expect(onText).not.toHaveBeenCalled();

      // Cancel mid-transcribing
      voice.onToggle();
      expect(voice.state).toBe("recording");
      voice.onToggle();
      expect(voice.state).toBe("transcribing");

      voice.cancel();
      expect(voice.state).toBe("idle");
      expect(voice.elapsedMs).toBe(0);
      vi.advanceTimersByTime(1_000);
      expect(onText).not.toHaveBeenCalled();

      dispose();
    });
  });

  it("detaches handlers and aborts cleanly when SpeechRecognition.stop() throws", () => {
    vi.useFakeTimers();
    const instances: MockSpeechRecognizer[] = [];
    class FailingStopRecognition implements MockSpeechRecognizer {
      start = vi.fn();
      stop = vi.fn(() => {
        throw new Error("stop failed");
      });
      abort = vi.fn();
      onresult: MockSpeechRecognizer["onresult"] = null;
      onend: MockSpeechRecognizer["onend"] = null;
      onerror: MockSpeechRecognizer["onerror"] = null;

      constructor() {
        instances.push(this);
      }
    }
    vi.stubGlobal("window", { SpeechRecognition: FailingStopRecognition });
    const onText = vi.fn();

    createRoot((dispose) => {
      const voice = createVoiceInput(onText);
      voice.onToggle();
      expect(voice.state).toBe("recording");
      expect(instances).toHaveLength(1);
      const rec = instances[0]!;
      const capturedOnResult = rec.onresult;
      expect(capturedOnResult).toBeTypeOf("function");

      vi.advanceTimersByTime(300);
      expect(voice.elapsedMs).toBeGreaterThanOrEqual(200);

      // Trigger stop(), which throws
      voice.onToggle();

      expect(rec.stop).toHaveBeenCalledTimes(1);
      expect(rec.abort).toHaveBeenCalledTimes(1);
      expect(rec.onresult).toBeNull();
      expect(rec.onend).toBeNull();
      expect(rec.onerror).toBeNull();
      expect(voice.state).toBe("idle");
      expect(voice.elapsedMs).toBe(0);

      // Even if a stale result callback fires after failure, onText must not run
      capturedOnResult?.({ results: [[{ transcript: "stale transcript" }]] });
      expect(onText).not.toHaveBeenCalled();

      dispose();
    });
  });

  it("detaches handlers and aborts active SpeechRecognition when cancelled", () => {
    vi.useFakeTimers();
    const instances: MockSpeechRecognizer[] = [];
    class MockRecognition implements MockSpeechRecognizer {
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      onresult: MockSpeechRecognizer["onresult"] = null;
      onend: MockSpeechRecognizer["onend"] = null;
      onerror: MockSpeechRecognizer["onerror"] = null;

      constructor() {
        instances.push(this);
      }
    }
    vi.stubGlobal("window", { SpeechRecognition: MockRecognition });
    const onText = vi.fn();

    createRoot((dispose) => {
      const voice = createVoiceInput(onText);
      voice.onToggle();
      const rec = instances[0]!;
      const capturedOnResult = rec.onresult;

      voice.cancel();
      expect(rec.abort).toHaveBeenCalledTimes(1);
      expect(rec.onresult).toBeNull();
      expect(rec.onend).toBeNull();
      expect(rec.onerror).toBeNull();
      expect(voice.state).toBe("idle");
      expect(voice.elapsedMs).toBe(0);

      capturedOnResult?.({ results: [[{ transcript: "late transcript" }]] });
      expect(onText).not.toHaveBeenCalled();

      dispose();
    });
  });
});
