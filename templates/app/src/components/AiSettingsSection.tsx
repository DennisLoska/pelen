import { Match, Show, Switch, type JSX } from "solid-js";
import type { AiCapabilityState } from "@pelen/kit/chat";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  createAiSettings,
  FallbackLadderEditor,
  formatCooldownTime,
  IconAlert,
  IconRefresh,
  ProviderStatusList,
  Skeleton,
  toast,
} from "@pelen/kit/ui";

function ladderSummary(chat: AiCapabilityState): string {
  return chat.routes.map((route) => `${route.provider}/${route.model}`).join(" -> ");
}

export interface AiSettingsSectionProps {
  apiBase?: string;
  onRefresh?: () => void | Promise<void>;
  class?: string;
}

export function AiSettingsSection(props: AiSettingsSectionProps): JSX.Element {
  const ctrl = createAiSettings({
    apiBase: props.apiBase ?? "/api",
  });
  void ctrl.refresh();

  const handleRefresh = async (): Promise<void> => {
    await ctrl.refresh();
    if (!ctrl.error()) {
      await props.onRefresh?.();
    }
  };

  return (
    <div class={cn("grid gap-6", props.class)}>
      <Switch>
        <Match when={ctrl.snapshot()}>
          {(snap) => {
            const chat = (): AiCapabilityState | undefined => snap().capabilities.chat;
            const effective = (): AiCapabilityState["effective"] => chat()?.effective ?? null;
            const effectiveStatus = (): AiCapabilityState["effectiveStatus"] => chat()?.effectiveStatus;

            const isEffectiveUnavailable = (): boolean => {
              const status = effectiveStatus();
              return effective() === null || (status !== undefined && status.state !== "ready");
            };

            const routingBadge = (): { label: string; variant: "default" | "secondary" } =>
              chat()?.ladder?.saved
                ? { label: "Custom Ladder", variant: "default" }
                : { label: "Deployment Ladder", variant: "secondary" };

            return (
              <>
                <Show when={ctrl.error()}>
                  <Alert variant="destructive">
                    <IconAlert size={16} />
                    <AlertTitle>Could not load AI settings.</AlertTitle>
                    <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
                      <span>Check your connection and try again.</span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleRefresh()}
                      >
                        Try again
                      </Button>
                    </AlertDescription>
                  </Alert>
                </Show>

                <Card>
                  <CardHeader>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>Active AI Model</CardTitle>
                      <Badge variant={routingBadge().variant}>
                        {routingBadge().label}
                      </Badge>
                    </div>
                    <CardDescription>
                      Effective provider and model currently serving AI requests.
                    </CardDescription>
                  </CardHeader>
                  <CardContent class="flex flex-col gap-3">
                    <div class="font-mono text-sm text-foreground">
                      {effective() !== null
                        ? `${effective()!.provider} / ${effective()!.model}`
                        : "No active model"}
                    </div>

                    <Show when={chat()?.routes.length ? chat() : undefined}>
                      {(state) => (
                        <div class="text-xs text-muted-foreground">
                          <span class="font-medium text-foreground">Fallback ladder: </span>
                          <span>{ladderSummary(state())}</span>
                        </div>
                      )}
                    </Show>

                    <Show when={isEffectiveUnavailable()}>
                      <Alert variant="destructive" class="border-warning/50 text-warning">
                        <IconAlert size={16} />
                        <AlertTitle>Active model unavailable</AlertTitle>
                        <AlertDescription>
                          <Show
                            when={effective() !== null || effectiveStatus() !== undefined}
                            fallback="No active model is configured and the effective route is currently unavailable."
                          >
                            The active model is currently unavailable
                            <Show when={effectiveStatus()?.cooldownUntil}>
                              {(until) => (
                                <>
                                  {" until "}
                                  <time datetime={until()}>{formatCooldownTime(until())}</time>
                                </>
                              )}
                            </Show>
                            .
                          </Show>
                        </AlertDescription>
                      </Alert>
                    </Show>
                  </CardContent>
                </Card>

                <Show when={chat()?.ladder}>
                  {(ladder) => (
                    <FallbackLadderEditor
                      capability="chat"
                      state={ladder()}
                      routes={chat()?.routes ?? []}
                      providers={chat()?.providers ?? []}
                      disabled={snap().models.disabled}
                      client={ctrl.client}
                      onSaved={(next) =>
                        toast({
                          title: next.capabilities.chat?.ladder?.saved
                            ? "Fallback ladder saved"
                            : "Fallback ladder reset to defaults",
                          variant: "success",
                        })
                      }
                      onReload={ctrl.refresh}
                    />
                  )}
                </Show>

                <Card>
                  <CardHeader>
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>Providers</CardTitle>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label="Refresh providers"
                        loading={ctrl.loading()}
                        onClick={() => void handleRefresh()}
                      >
                        <Show when={!ctrl.loading()}>
                          <IconRefresh size={14} />
                        </Show>
                        Refresh
                      </Button>
                    </div>
                    <CardDescription>
                      Provider availability in fallback ladder order.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ProviderStatusList
                      providers={snap().providers}
                      ladder={(chat()?.routes ?? []).map((route) => route.provider)}
                    />
                  </CardContent>
                </Card>
              </>
            );
          }}
        </Match>

        <Match when={ctrl.loading()}>
          <Card>
            <CardHeader>
              <Skeleton data-slot="skeleton" class="h-5 w-40" />
              <Skeleton data-slot="skeleton" class="h-4 w-64" />
            </CardHeader>
            <CardContent class="flex flex-col gap-3">
              <Skeleton data-slot="skeleton" class="h-5 w-48" />
              <Skeleton data-slot="skeleton" class="h-4 w-72" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <Skeleton data-slot="skeleton" class="h-5 w-36" />
            </CardHeader>
            <CardContent class="flex flex-col gap-2">
              <Skeleton data-slot="skeleton" class="h-14 w-full" />
              <Skeleton data-slot="skeleton" class="h-14 w-full" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <Skeleton data-slot="skeleton" class="h-5 w-28" />
            </CardHeader>
            <CardContent class="flex flex-col gap-2">
              <Skeleton data-slot="skeleton" class="h-10 w-full" />
              <Skeleton data-slot="skeleton" class="h-10 w-full" />
            </CardContent>
          </Card>
        </Match>

        <Match when={ctrl.error()}>
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>Could not load AI settings.</AlertTitle>
            <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
              <span>Check your connection and try again.</span>
              <Button variant="outline" size="sm" onClick={() => void handleRefresh()}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        </Match>
      </Switch>
    </div>
  );
}
