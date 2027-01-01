import { createUniqueId, For, onMount, Show, type JSX } from "solid-js";
import { formatBytes } from "../chat/attachment-strip.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert, IconCheck, IconDownload, IconTrash, IconX } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { ProgressBar } from "../primitives/progress-bar.js";
import type { VoiceController } from "./create-voice-controller.js";
import type { LocalVoiceModel } from "./types.js";

/** Props for {@link LocalVoiceModels}. */
export interface LocalVoiceModelsProps {
  /** Voice controller whose {@link VoiceController.localModels} are shown. Read once. */
  controller: VoiceController;
  /** Additional classes merged onto the root element. */
  class?: string;
}

/** Whether local models run on the GPU, on the CPU or not at all. */
function RuntimeStatus(props: { controller: VoiceController }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const info = () => props.controller.localRuntime();
  const badge = () => {
    switch (info()?.executionProvider) {
      case "webgpu":
        return { label: t().runtimeWebGpuReady, variant: "success" } as const;
      case "wasm":
        return { label: t().runtimeWasmFallback, variant: "warning" } as const;
      default:
        return props.controller.localModels.checkingRuntime()
          ? ({ label: t().runtimeChecking, variant: "outline" } as const)
          : ({ label: t().runtimeUnsupported, variant: "destructive" } as const);
    }
  };
  return (
    <div class="grid gap-1">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-sm font-medium text-foreground">{t().runtimeStatusLabel}</span>
        <Badge variant={badge().variant}>{badge().label}</Badge>
      </div>
      <Show when={info()}>
        {(runtime) => <p class="text-xs text-muted-foreground">{runtime().statusMessage}</p>}
      </Show>
    </div>
  );
}

function ModelItem(props: { controller: VoiceController; model: LocalVoiceModel }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const nameId = createUniqueId();
  const models = props.controller.localModels;
  const model = props.model;
  const status = () => models.status(model.id);
  const progress = () => models.progress(model.id);
  const installed = () => status()?.installed === true;
  const active = () => installed() && props.controller.localModelId() === model.id;
  // Also after a download that stopped half way.
  const hasFiles = () => installed() || (status()?.bytesStored ?? 0) > 0;

  return (
    <li
      data-local-model-id={model.id}
      aria-labelledby={nameId}
      class={cn("grid grid-cols-1 gap-3 rounded-lg border p-3", active() ? "border-primary/60" : "border-border")}
    >
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span id={nameId} class="text-sm font-medium text-foreground">{model.label}</span>
            <Show when={model.recommended}><Badge>{t().recommendedBadge}</Badge></Show>
            <Show when={active()}><Badge variant="success">{t().activeModelBadge}</Badge></Show>
            <Show when={installed()}><Badge variant="secondary">{t().installedBadge}</Badge></Show>
          </div>
          <p class="text-xs text-muted-foreground">{model.description}</p>
          <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Badge variant="outline">{model.license}</Badge>
            <Badge variant="outline">{formatBytes(model.totalBytes)}</Badge>
            <Badge variant="outline">
              {model.languages.includes("multilingual") ? t().multilingualBadge : t().englishBadge}
            </Badge>
            <Badge variant="outline">{model.quantization.toUpperCase()}</Badge>
            <Badge variant={model.supportsWebGpu ? "secondary" : "outline"}>
              {model.supportsWebGpu ? "WebGPU" : "WASM"}
            </Badge>
          </div>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-1.5">
          <Show
            when={!progress()}
            fallback={
              <Button size="sm" variant="outline" aria-describedby={nameId} onClick={() => models.cancelDownload(model.id)}>
                <IconX size={14} />
                {t().cancelDownload}
              </Button>
            }
          >
            <Show when={!installed()}>
              <Button size="sm" aria-describedby={nameId} onClick={() => void models.download(model)}>
                <IconDownload size={14} />
                {t().downloadModel}
              </Button>
            </Show>
            <Show when={installed() && !active()}>
              <Button size="sm" variant="outline" aria-describedby={nameId} onClick={() => props.controller.setLocalModelId(model)}>
                <IconCheck size={14} />
                {t().useModel}
              </Button>
            </Show>
            <Show when={hasFiles()}>
              <Button size="sm" variant="ghost" aria-describedby={nameId} onClick={() => void models.remove(model)}>
                <IconTrash size={14} />
                {t().deleteCache}
              </Button>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={progress()}>
        {(download) => (
          <ProgressBar
            value={download().percent}
            max={100}
            size="sm"
            showValue
            label={t().downloadingProgress(model.label)}
          />
        )}
      </Show>
    </li>
  );
}

/**
 * Lets users download, choose and delete the speech models that run in the browser.
 *
 * @remarks The downloads belong to the voice controller. They go on while the block is not shown, and the
 * block shows their progress again when it comes back.
 * @example
 * ```tsx
 * import { LocalVoiceModels, createVoiceController } from "@pelen/kit/ui";
 *
 * export function LocalModels() {
 *   const voice = createVoiceController({ defaultMode: "local" });
 *   return <LocalVoiceModels controller={voice} />;
 * }
 * ```
 */
export function LocalVoiceModels(props: LocalVoiceModelsProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().voice;
  const controller = props.controller;
  onMount(() => void controller.localModels.refresh());
  return (
    <div role="group" aria-label={t().modeLocalLabel} class={cn("grid min-w-0 grid-cols-1 content-start gap-4", props.class)}>
      <RuntimeStatus controller={controller} />
      <Show when={controller.localModels.error()}>
        {(message) => (
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>{t().localActionErrorTitle}</AlertTitle>
            <AlertDescription>{message()}</AlertDescription>
          </Alert>
        )}
      </Show>
      <ul role="list" aria-label={t().localModelsLabel} class="grid grid-cols-1 gap-3">
        <For each={controller.localModels.models}>
          {(model) => <ModelItem controller={controller} model={model} />}
        </For>
      </ul>
    </div>
  );
}
