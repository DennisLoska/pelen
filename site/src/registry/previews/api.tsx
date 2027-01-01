import {
  Badge,
  Button,
  CostBadge,
  PelenApiProvider,
  PelenUiProvider,
  pelenEndpoints,
  usePelenApi,
  usePelenUi,
  type PelenUiLocale,
} from "@pelen/kit/ui";
import { createSignal, type Component } from "solid-js";

function ApiEndpoints() {
  const endpoints = pelenEndpoints(usePelenApi()?.apiBase);
  return (
    <div class="grid gap-2 text-sm">
      <code>POST {endpoints.chat}</code>
      <code>GET {endpoints.aiSettings}</code>
      <code>GET {endpoints.stream}</code>
    </div>
  );
}

function LocalizedSample() {
  const ui = usePelenUi();
  return (
    <div class="flex flex-wrap items-center gap-3 text-sm">
      <Badge variant="outline">{ui.locale()}</Badge>
      <CostBadge costUsd={1.25} tokens={4_200} />
      <span class="text-muted-foreground">{ui.messages().chat.newChat}</span>
    </div>
  );
}

function PelenUiProviderPreview() {
  const [locale, setLocale] = createSignal<PelenUiLocale>("en");
  return (
    <div class="grid gap-3">
      <div class="flex items-center gap-2">
        <Button
          size="sm"
          variant={locale() === "en" ? "default" : "outline"}
          onClick={() => setLocale("en")}
        >
          English
        </Button>
        <Button
          size="sm"
          variant={locale() === "de" ? "default" : "outline"}
          onClick={() => setLocale("de")}
        >
          Deutsch
        </Button>
      </div>
      <PelenUiProvider locale={locale()}>
        <LocalizedSample />
      </PelenUiProvider>
    </div>
  );
}

export const apiPreviews: Record<string, Component> = {
  "pelen-api-provider": () => (
  <PelenApiProvider apiBase="/api">
    <ApiEndpoints />
  </PelenApiProvider>
),
  "pelen-ui-provider": PelenUiProviderPreview,
};
