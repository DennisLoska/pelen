import { For, type JSX } from "solid-js";
import type { AiCapability } from "@pelen/kit/chat";
import {
  ActiveRoute,
  AiSettingsAlert,
  AiSettingsProvider,
  Button,
  CapabilityLabel,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  FallbackLadderEditor,
  ModelManager,
  ModelPicker,
  ProviderStatusList,
  useAiSettings,
} from "@pelen/kit/ui";

/** Add "embedding", "image" or "transcription" after you enabled them in `server/app.ts`. */
const CAPABILITIES: readonly AiCapability[] = ["chat"];

function RefreshButton(): JSX.Element {
  const settings = useAiSettings();
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label="Refresh providers"
      loading={settings.loading()}
      onClick={() => void settings.refresh()}
    >
      Refresh
    </Button>
  );
}

export interface AiSettingsSectionProps {
  apiBase?: string;
  class?: string;
}

/**
 * AI settings composed from independent blocks. They share one request and one ladder draft, so you can
 * move, repeat or remove any of them.
 */
export function AiSettingsSection(props: AiSettingsSectionProps): JSX.Element {
  return (
    <AiSettingsProvider apiBase={props.apiBase}>
      <div class={cn("grid gap-8", props.class)}>
        <AiSettingsAlert />

        <div class="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(20rem,1fr))]">
          <For each={CAPABILITIES}>
            {(capability) => (
              <Card>
                <CardHeader>
                  <CapabilityLabel capability={capability} variant="heading" as="h2" description />
                </CardHeader>
                <CardContent class="grid gap-5">
                  <ActiveRoute capability={capability} />
                  <ModelPicker capability={capability} />
                </CardContent>
              </Card>
            )}
          </For>
        </div>

        <section class="grid gap-4" aria-labelledby="fallback-order">
          <div class="grid gap-1">
            <h2 id="fallback-order" class="text-base font-semibold tracking-tight">Fallback order</h2>
            <p class="text-sm text-muted-foreground">When the first model cannot answer, the next one takes over.</p>
          </div>
          <div class="grid gap-x-8 gap-y-10 md:grid-cols-[repeat(auto-fit,minmax(20rem,1fr))]">
            <For each={CAPABILITIES}>{(capability) => <FallbackLadderEditor capability={capability} />}</For>
          </div>
        </section>

        <div class="grid items-start gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Providers</CardTitle>
                <RefreshButton />
              </div>
              <CardDescription>Availability, estimated cost and remaining limits.</CardDescription>
            </CardHeader>
            <CardContent>
              <ProviderStatusList />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Text models</CardTitle>
              <CardDescription>Turn off models that nobody should choose.</CardDescription>
            </CardHeader>
            <CardContent>
              <ModelManager />
            </CardContent>
          </Card>
        </div>
      </div>
    </AiSettingsProvider>
  );
}
