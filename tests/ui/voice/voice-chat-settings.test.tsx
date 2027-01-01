import { render } from "@solidjs/testing-library";
import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatSettingsProvider, createChatSettings } from "../../../src/ui/chat/chat-settings.js";
import {
  createVoiceController,
  type VoiceController,
  type VoiceControllerOptions,
} from "../../../src/ui/voice/create-voice-controller.js";
import { installFakeMediaRecorder, installMediaGlobals } from "../helpers/voice-fakes.js";

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

const voiceSettings = () => createChatSettings({ persist: false, defaults: { vadEnabled: true } });

function controllerWith(options: VoiceControllerOptions): VoiceController {
  return createRoot((dispose) => {
    disposers.push(dispose);
    return createVoiceController({
      defaultMode: "provider",
      persistMode: false,
      transcribeAudio: async () => ({ text: "hello" }),
      ...options,
    });
  });
}

describe("createVoiceController with chat settings", () => {
  it("releases the microphone of a recording when speech-to-text is turned off", async () => {
    const media = installFakeMediaRecorder();
    disposers.push(media.restore);
    const settings = voiceSettings();
    const voice = controllerWith({ settings });
    await voice.start();
    expect(voice.state()).toBe("recording");

    settings.setSttEnabled(false);
    expect(media.trackStop).toHaveBeenCalled();
    expect(voice.state()).toBe("idle");
  });

  it("releases a microphone that is granted only after speech-to-text was turned off", async () => {
    let grant!: (stream: MediaStream) => void;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => { grant = resolve; }));
    disposers.push(installMediaGlobals({ getUserMedia, mediaRecorder: class {} }).restore);
    const settings = voiceSettings();
    const voice = controllerWith({ settings });
    const started = voice.start();
    settings.setSttEnabled(false);
    const stop = vi.fn();
    grant({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await started;
    expect(stop).toHaveBeenCalled();
    expect(voice.state()).toBe("idle");
  });

  it.each(["setVadEnabled", "setSttEnabled"] as const)(
    "releases a microphone for voice activity detection that is granted only after %s(false)",
    async (turnOff) => {
      let grant!: (stream: MediaStream) => void;
      const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => { grant = resolve; }));
      class FakeAudioContext {
        close = async () => undefined;
      }
      disposers.push(installMediaGlobals({ getUserMedia, audioContext: FakeAudioContext }).restore);
      const settings = voiceSettings();
      const voice = controllerWith({ settings });
      const started = voice.startVad();
      await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled());

      settings[turnOff](false);
      const stop = vi.fn();
      grant({ getTracks: () => [{ stop }], getAudioTracks: () => [] } as unknown as MediaStream);
      await started;
      expect(stop).toHaveBeenCalledTimes(1);
      expect(voice.vadActive()).toBe(false);
      expect(voice.error()).toBeNull();
    },
  );

  it("does not report a denied microphone after speech-to-text was turned off", async () => {
    let deny!: (error: Error) => void;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((_resolve, reject) => { deny = reject; }));
    disposers.push(installMediaGlobals({ getUserMedia, mediaRecorder: class {} }).restore);
    const settings = voiceSettings();
    const onError = vi.fn();
    const voice = controllerWith({ settings, onError });
    const started = voice.start();
    settings.setSttEnabled(false);
    deny(new Error("denied"));
    await started;
    expect(voice.error()).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  it.each(["setVadEnabled", "setSttEnabled"] as const)("stops voice activity detection on %s(false)", async (turnOff) => {
    const close = vi.fn();
    const settings = voiceSettings();
    const voice = controllerWith({ settings, openVadMicrophone: async () => ({ sampleRate: 16_000, close }) });
    await voice.startVad();
    expect(voice.vadActive()).toBe(true);

    settings[turnOff](false);
    expect(close).toHaveBeenCalledTimes(1);
    expect(voice.vadActive()).toBe(false);
  });

  it("keeps a dictation running when only voice activity detection is turned off", async () => {
    disposers.push(installFakeMediaRecorder().restore);
    const settings = voiceSettings();
    const voice = controllerWith({ settings });
    await voice.start();
    settings.setVadEnabled(false);
    expect(voice.state()).toBe("recording");
  });

  it("follows the nearest ChatSettingsProvider and never starts by itself", async () => {
    const media = installFakeMediaRecorder();
    disposers.push(media.restore);
    const settings = createChatSettings({ persist: false, defaults: { sttEnabled: false } });
    let voice!: VoiceController;
    const Voice = () => {
      voice = createVoiceController({ defaultMode: "provider", persistMode: false, transcribeAudio: async () => ({ text: "" }) });
      return null;
    };
    render(() => <ChatSettingsProvider settings={settings}><Voice /></ChatSettingsProvider>);
    settings.update({ sttEnabled: true, vadEnabled: true });
    expect(media.getUserMedia).not.toHaveBeenCalled();

    await voice.start();
    expect(voice.state()).toBe("recording");
    settings.setSttEnabled(false);
    expect(voice.state()).toBe("idle");
  });

  it("follows the settings without a reactive owner", async () => {
    disposers.push(installFakeMediaRecorder().restore);
    const settings = voiceSettings();
    const voice = createVoiceController({
      settings,
      defaultMode: "provider",
      persistMode: false,
      transcribeAudio: async () => ({ text: "" }),
    });
    await voice.start();
    settings.setSttEnabled(false);
    expect(voice.state()).toBe("idle");
  });
});
