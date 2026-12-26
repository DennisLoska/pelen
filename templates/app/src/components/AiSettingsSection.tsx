import { Match, Show, Switch, type JSX } from "solid-js";
import type { AiSettingsSnapshot } from "@pelen/kit/chat";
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

function ladderSummary(snapshot: AiSettingsSnapshot): string {
  const routes = snapshot.ladderRoutes;
  if (
    routes !== undefined &&
    routes.length > 0 &&
    new Set(routes.map((route) => route.provider)).size < routes.length
  ) {
    return routes.map((route) => `${route.provider}/${route.model}`).join(" -> ");
  }
  return snapshot.ladder.join(" -> ");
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
            const effectiveStatus = (): AiSettingsSnapshot["effectiveStatus"] =>
              snap().effectiveStatus ??
              (snap().effective
                ? snap().providers.find((provider) => provider.id === snap().effective?.provider)
                : undefined);

            const isEffectiveUnavailable = (): boolean => {
              if (snap().effective === null) {
                return true;
              }
              const provider = effectiveStatus();
              return provider !== undefined && provider.state !== "ready";
            };

            const routingBadge = (): { label: string; variant: "default" | "secondary" } => {
              if (snap().source === "override") {
                return { label: "Model Override", variant: "default" };
              }
              if (snap().ladderSettings?.saved) {
                return { label: "Custom Ladder", variant: "default" };
              }
              return { label: "Deployment Defaults", variant: "secondary" };
            };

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
                      {snap().effective !== null
                        ? `${snap().effective!.provider} / ${snap().effective!.model}`
                        : "No active model"}
                    </div>

                    <Show when={snap().ladder.length > 0 || (snap().ladderRoutes?.length ?? 0) > 0}>
                      <div class="text-xs text-muted-foreground">
                        <span class="font-medium text-foreground">Fallback ladder: </span>
                        <span>{ladderSummary(snap())}</span>
                      </div>
                    </Show>

                    <Show when={isEffectiveUnavailable()}>
                      <Alert variant="destructive" class="border-warning/50 text-warning">
                        <IconAlert size={16} />
                        <AlertTitle>Active model unavailable</AlertTitle>
                        <AlertDescription>
                          <Show
                            when={snap().effective !== null || effectiveStatus() !== undefined}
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

                <Show when={snap().ladderSettings}>
                  {(state) => (
                    <FallbackLadderEditor
                      state={state()}
                      routes={snap().ladderRoutes}
                      providers={snap().providers}
                      activeOverride={snap().override}
                      client={ctrl.ladder}
                      onSaved={(next) => {
                        ctrl.applySnapshot(next);
                        toast({
                          title: next.ladderSettings?.saved
                            ? "Fallback ladder saved"
                            : "Fallback ladder reset to defaults",
                          variant: "success",
                        });
                      }}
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
                      ladder={snap().ladder}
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
