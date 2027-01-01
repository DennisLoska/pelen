import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  LOCAL_VOICE_MODELS,
  createDefaultModelStore,
  deleteLocalModel,
  downloadLocalModel,
  getLocalModelStatus,
  type DownloadLocalModelOptions,
} from "./local-models.js";
import type {
  LocalModelDownloadProgress,
  LocalModelStatus,
  LocalModelStore,
  LocalVoiceModel,
} from "./types.js";

/** Options for the local speech models of a {@link VoiceController}. */
export interface LocalVoiceModelsOptions {
  /**
   * Models that users can download.
   * @default undefined
   * Offers {@link LOCAL_VOICE_MODELS}.
   */
  models?: readonly LocalVoiceModel[];
  /**
   * Cache for the model files.
   * @default undefined
   * Uses {@link createDefaultModelStore}.
   */
  store?: LocalModelStore;
  /** Custom `fetch` implementation for the downloads. @default undefined */
  fetch?: typeof fetch;
  /**
   * Downloads the files of one model into the cache.
   * @default undefined
   * Uses {@link downloadLocalModel}.
   */
  download?: (
    model: LocalVoiceModel,
    options?: DownloadLocalModelOptions,
  ) => Promise<Record<string, Uint8Array>>;
}

/**
 * Downloads and caches of the local speech models, available as {@link VoiceController.localModels}.
 * Downloads continue while no component shows them.
 */
export interface LocalVoiceModelsController {
  /** Models that users can download. */
  readonly models: readonly LocalVoiceModel[];
  /** `true` until the browser was checked for WebGPU and WASM. {@link VoiceController.localRuntime} has the result. */
  checkingRuntime: Accessor<boolean>;
  /** Cached files of one model, or `undefined` before the first {@link LocalVoiceModelsController.refresh}. */
  status(modelId: string): LocalModelStatus | undefined;
  /** Progress of a running download, or `undefined`. */
  progress(modelId: string): LocalModelDownloadProgress | undefined;
  /** Why the last action failed, or `null`. */
  error: Accessor<string | null>;
  /** Checks the caches, and the browser unless that is done. Never rejects. */
  refresh(): Promise<void>;
  /** Downloads a model unless its download is already running. Never rejects. */
  download(model: LocalVoiceModel): Promise<void>;
  /** Cancels a running download. Files that are complete stay in the cache. */
  cancelDownload(modelId: string): void;
  /** Deletes the cached files of a model and unloads it. Never rejects. */
  remove(model: LocalVoiceModel): Promise<void>;
}

/** What the models need from the voice controller that owns them. */
interface LocalVoiceModelsHost {
  runtimeKnown: () => boolean;
  checkRuntime: () => Promise<unknown>;
  unload: (modelId: string) => Promise<void>;
}

const messageOf = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

/** Creates the model state of one voice controller. */
export function createLocalVoiceModels(
  options: LocalVoiceModelsOptions,
  host: LocalVoiceModelsHost,
): LocalVoiceModelsController {
  const models = options.models ?? LOCAL_VOICE_MODELS;
  let defaultStore: LocalModelStore | undefined;
  // Created on first use, because servers have no cache.
  const store = (): LocalModelStore => options.store ?? (defaultStore ??= createDefaultModelStore());

  const [runtimeFailed, setRuntimeFailed] = createSignal(false);
  const [statuses, setStatuses] = createSignal<Readonly<Record<string, LocalModelStatus>>>({});
  const [downloads, setDownloads] = createSignal<Readonly<Record<string, LocalModelDownloadProgress>>>({});
  const [error, setError] = createSignal<string | null>(null);
  const aborts = new Map<string, AbortController>();
  let disposed = false;
  let runtimeRunning = false;
  let statusRun = 0;

  const checkRuntime = async (): Promise<void> => {
    if (host.runtimeKnown() || runtimeRunning) return;
    runtimeRunning = true;
    setRuntimeFailed(false);
    // Without a result, the runtime counts as unsupported.
    const failed = await host.checkRuntime().then(() => false, () => true);
    runtimeRunning = false;
    if (!disposed) setRuntimeFailed(failed);
  };

  const checkCaches = async (): Promise<void> => {
    const run = ++statusRun;
    const isCurrent = (): boolean => !disposed && run === statusRun;
    try {
      const target = store();
      const entries = await Promise.all(
        models.map(async (model) => [model.id, await getLocalModelStatus(model, { store: target })] as const),
      );
      if (isCurrent()) setStatuses(Object.fromEntries(entries));
    } catch (err) {
      if (isCurrent()) setError(messageOf(err, "Could not inspect cached local models."));
    }
  };

  const cancelDownload = (modelId: string): void => {
    aborts.get(modelId)?.abort();
    aborts.delete(modelId);
    setDownloads((all) => without(all, modelId));
  };

  const download = async (model: LocalVoiceModel): Promise<void> => {
    if (disposed || aborts.has(model.id)) return;
    const abort = new AbortController();
    aborts.set(model.id, abort);
    // False after a cancel, also when the same model is downloaded again.
    const isCurrent = (): boolean => !disposed && aborts.get(model.id) === abort;
    const [first] = model.files;
    setError(null);
    setDownloads((all) => ({
      ...all,
      [model.id]: {
        modelId: model.id,
        fileRole: first?.role ?? "encoder",
        fileUrl: first?.url ?? "",
        fileIndex: 0,
        fileCount: model.files.length,
        fileLoadedBytes: 0,
        fileTotalBytes: first?.sizeBytes ?? model.totalBytes,
        loadedBytes: 0,
        totalBytes: model.totalBytes,
        percent: 0,
        fromCache: false,
      },
    }));
    try {
      await (options.download ?? downloadLocalModel)(model, {
        store: store(),
        signal: abort.signal,
        ...(options.fetch !== undefined ? { fetchFn: options.fetch } : {}),
        onProgress: (progress) => {
          if (isCurrent()) setDownloads((all) => ({ ...all, [model.id]: progress }));
        },
      });
    } catch (err) {
      if (isCurrent()) setError(messageOf(err, "Model download failed."));
    }
    if (disposed) return;
    // Before the progress ends, so the download button does not flash.
    await checkCaches();
    if (isCurrent()) {
      aborts.delete(model.id);
      setDownloads((all) => without(all, model.id));
    }
  };

  const remove = async (model: LocalVoiceModel): Promise<void> => {
    cancelDownload(model.id);
    setError(null);
    try {
      await deleteLocalModel(model, { store: store() });
      await host.unload(model.id);
    } catch (err) {
      if (!disposed) setError(messageOf(err, "Could not delete cached model."));
      return;
    }
    if (!disposed) await checkCaches();
  };

  if (getOwner()) {
    onCleanup(() => {
      disposed = true;
      for (const abort of aborts.values()) abort.abort();
      aborts.clear();
    });
  }

  return {
    models,
    checkingRuntime: () => !host.runtimeKnown() && !runtimeFailed(),
    status: (modelId) => statuses()[modelId],
    progress: (modelId) => downloads()[modelId],
    error,
    refresh: async () => {
      await Promise.all([checkRuntime(), checkCaches()]);
    },
    download,
    cancelDownload,
    remove,
  };
}
