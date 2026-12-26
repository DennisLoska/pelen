import { createMemo, createSignal, For, Match, Show, Switch, untrack, type JSX } from "solid-js";
import type {
  UsageSnapshot,
  UsageSnapshotBudget,
  UsageSnapshotCap,
  UsageSnapshotRow,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { cn } from "../cn.js";
import { MetricCard } from "../data/metric-card.js";
import { usePelenUi, type PelenUiUsageMessages } from "../i18n/index.js";
import { IconAlert, IconRefresh } from "../icons.js";
import { Alert, AlertDescription, AlertTitle } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../primitives/card.js";
import { EmptyState } from "../primitives/empty-state.js";
import { ProgressBar, type ProgressTone } from "../primitives/progress-bar.js";
import { Select, type SelectOption } from "../primitives/select.js";
import { Skeleton } from "../primitives/skeleton.js";
import { Spinner } from "../primitives/spinner.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../primitives/table.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs.js";
import {
  createUsageCost,
  type CreateUsageCostOptions,
  type UsageCostController,
  type UsageCostRange,
} from "./create-usage-cost.js";
import { formatCostUsd, formatTokenCount } from "./format-usage.js";

/** Props for {@link UsageCostPanel}. */
export interface UsageCostPanelProps extends CreateUsageCostOptions {
  /**
   * Optional externally managed {@link UsageCostController}. When provided, the panel renders
   * directly from it without creating a second client or issuing a duplicate load.
   */
  controller?: UsageCostController;
  /** Additional classes merged onto the root container. */
  class?: string;
}

type BreakdownTabId = "providers" | "models" | "scopes";

interface BreakdownTab {
  id: BreakdownTabId;
  label: string;
  keyHeader: string;
  rows: readonly UsageSnapshotRow[];
}

function buildRangeOptions(messages: PelenUiUsageMessages): SelectOption[] {
  return [
    { value: "24h", label: messages.range24h },
    { value: "7d", label: messages.range7d },
    { value: "30d", label: messages.range30d },
    { value: "all", label: messages.rangeAll },
  ];
}

function rangeLabel(range: UsageCostRange, messages: PelenUiUsageMessages): string {
  switch (range) {
    case "24h":
      return messages.range24h;
    case "7d":
      return messages.range7d;
    case "30d":
      return messages.range30d;
    case "all":
      return messages.rangeAll;
  }
}

function formatUpdatedIso(epochMs: number): string | undefined {
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatUpdatedTime(epochMs: number, locale?: string): string {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) {
    return "\u2014";
  }
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }
}

function sortBreakdownRows(rows: readonly UsageSnapshotRow[]): UsageSnapshotRow[] {
  return [...rows].sort((a, b) => {
    if (b.estimatedCostUsd !== a.estimatedCostUsd) {
      return b.estimatedCostUsd - a.estimatedCostUsd;
    }
    if (b.totalTokens !== a.totalTokens) {
      return b.totalTokens - a.totalTokens;
    }
    if (b.requests !== a.requests) {
      return b.requests - a.requests;
    }
    if (a.key === b.key) {
      return 0;
    }
    if (a.key === null) {
      return 1;
    }
    if (b.key === null) {
      return -1;
    }
    return a.key.localeCompare(b.key);
  });
}

function computeCapMetrics(
  cap: UsageSnapshotCap,
  locale?: string,
): {
  clampedPercent: number;
  percentLabel: string;
  tone: ProgressTone;
} {
  let rawRatio: number;
  if (cap.utilization !== undefined && Number.isFinite(cap.utilization) && cap.utilization >= 0) {
    rawRatio = cap.utilization;
  } else if (
    Number.isFinite(cap.capUsd) &&
    cap.capUsd > 0 &&
    Number.isFinite(cap.spentUsd) &&
    cap.spentUsd >= 0
  ) {
    rawRatio = cap.spentUsd / cap.capUsd;
  } else if (cap.capUsd === 0 && (cap.spentUsd > 0 || cap.exceeded || cap.blocked)) {
    rawRatio = 1;
  } else {
    rawRatio = 0;
  }
  const actualPercent = Number.isFinite(rawRatio) ? Math.max(0, rawRatio * 100) : 0;
  const clampedPercent = Math.min(100, Math.round(actualPercent));
  const roundedOneDecimal = Math.round(actualPercent * 10) / 10;
  let formattedNumber: string;
  if (!locale) {
    formattedNumber = Number.isInteger(roundedOneDecimal)
      ? String(roundedOneDecimal)
      : roundedOneDecimal.toFixed(1);
  } else {
    try {
      formattedNumber = new Intl.NumberFormat(locale, {
        minimumFractionDigits: Number.isInteger(roundedOneDecimal) ? 0 : 1,
        maximumFractionDigits: 1,
      }).format(roundedOneDecimal);
    } catch {
      formattedNumber = Number.isInteger(roundedOneDecimal)
        ? String(roundedOneDecimal)
        : roundedOneDecimal.toFixed(1);
    }
  }
  const percentLabel = `${formattedNumber}%`;
  const tone: ProgressTone =
    cap.blocked || cap.exceeded ? "destructive" : actualPercent >= 80 ? "warning" : "primary";
  return { clampedPercent, percentLabel, tone };
}

function hasBudgetCaps(budget: UsageSnapshotBudget | undefined): budget is UsageSnapshotBudget {
  return budget !== undefined && (budget.total !== undefined || budget.providers.length > 0);
}

function BudgetCapRow(props: { label: string; cap: UsageSnapshotCap }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const locale = () => ui.formatLocale();
  const metrics = createMemo(() => computeCapMetrics(props.cap, locale()));
  return (
    <div class="flex flex-col gap-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex min-w-0 items-center gap-2">
          <span class="truncate font-medium text-foreground">{props.label}</span>
          <Show when={props.cap.blocked}>
            <Badge variant="destructive">{t().budgetBlocked}</Badge>
          </Show>
          <Show when={props.cap.exceeded && !props.cap.blocked}>
            <Badge variant="destructive">{t().budgetExceeded}</Badge>
          </Show>
        </div>
        <span class="shrink-0 font-mono text-muted-foreground tabular-nums">
          {formatCostUsd(props.cap.spentUsd, { locale: locale() })} /{" "}
          {formatCostUsd(props.cap.capUsd, { locale: locale() })} ({metrics().percentLabel})
        </span>
      </div>
      <ProgressBar
        ariaLabel={t().budgetUtilizationAria(props.label)}
        value={metrics().clampedPercent}
        max={100}
        tone={metrics().tone}
        size="sm"
      />
    </div>
  );
}

/**
 * Displays a {@link UsageSnapshot} with time-range filtering, spend and token KPIs, Budget Policy
 * utilization and provider, model and scope breakdowns.
 *
 * When `controller` is omitted, the panel creates its own {@link createUsageCost} controller and
 * loads the initial snapshot on mount. Target precedence is `controller` > `client` > `endpoint` >
 * `apiBase` > the nearest {@link PelenApiProvider} > default `usageEndpoints()`.
 *
 * @example
 * ```tsx
 * import { PelenApiProvider, UsageCostPanel } from "@pelen/kit/ui";
 *
 * export function UsagePage() {
 *   return (
 *     <PelenApiProvider apiBase="/api">
 *       <UsageCostPanel />
 *     </PelenApiProvider>
 *   );
 * }
 * ```
 * @example
 * ```tsx
 * import { createUsageClient } from "@pelen/kit/chat";
 * import { UsageCostPanel } from "@pelen/kit/ui";
 *
 * const client = createUsageClient({ endpoint: "https://example.com/api/ai/usage" });
 *
 * export function StandaloneUsage() {
 *   return <UsageCostPanel client={client} initialRange="24h" />;
 * }
 * ```
 */
export function UsageCostPanel(props: UsageCostPanelProps): JSX.Element {
  const api = usePelenApi();
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const formatLocale = () => ui.formatLocale();
  const [selectedTab, setSelectedTab] = createSignal<BreakdownTabId>("providers");
  const rangeOptions = createMemo(() => buildRangeOptions(t()));

  const internalController = createMemo<UsageCostController | undefined>(() => {
    if (props.controller !== undefined) {
      return undefined;
    }
    const initialRange = props.initialRange;
    const rangeOpt = initialRange !== undefined ? { initialRange } : {};
    const client = props.client;
    if (client !== undefined) {
      return untrack(() => {
        const ctrl = createUsageCost({ client, ...rangeOpt });
        void ctrl.refresh();
        return ctrl;
      });
    }
    const endpoint = props.endpoint;
    if (endpoint !== undefined) {
      return untrack(() => {
        const ctrl = createUsageCost({ endpoint, ...rangeOpt });
        void ctrl.refresh();
        return ctrl;
      });
    }
    const apiBase = props.apiBase ?? api?.apiBase;
    return untrack(() => {
      const ctrl = createUsageCost({
        ...(apiBase !== undefined ? { apiBase } : {}),
        ...rangeOpt,
      });
      void ctrl.refresh();
      return ctrl;
    });
  });

  const controller = (): UsageCostController => props.controller ?? internalController()!;
  const snapshot = (): UsageSnapshot | undefined => controller().snapshot();
  const isBusy = (): boolean => controller().loading() || controller().refreshing();

  const availableTabs = createMemo<BreakdownTab[]>(() => {
    const snap = snapshot();
    if (!snap) {
      return [];
    }
    const messages = t();
    const tabs: BreakdownTab[] = [];
    if (snap.byProvider !== undefined) {
      tabs.push({
        id: "providers",
        label: messages.tabProviders,
        keyHeader: messages.colProvider,
        rows: snap.byProvider,
      });
    }
    if (snap.byModel !== undefined) {
      tabs.push({
        id: "models",
        label: messages.tabModels,
        keyHeader: messages.colModel,
        rows: snap.byModel,
      });
    }
    if (snap.byScope !== undefined) {
      tabs.push({
        id: "scopes",
        label: messages.tabScopes,
        keyHeader: messages.colScope,
        rows: snap.byScope,
      });
    }
    return tabs;
  });

  const activeTabId = createMemo<BreakdownTabId | undefined>(() => {
    const tabs = availableTabs();
    if (tabs.length === 0) {
      return undefined;
    }
    const current = selectedTab();
    return tabs.some((tab) => tab.id === current) ? current : tabs[0]!.id;
  });

  const statusAnnouncement = createMemo<string>(() => {
    const ctrl = controller();
    const messages = t();
    const currentRange = rangeLabel(ctrl.range(), messages);
    if (ctrl.loading()) {
      return messages.statusLoading(currentRange);
    }
    if (ctrl.refreshing()) {
      return messages.statusRefreshing(currentRange);
    }
    const err = ctrl.error();
    if (err) {
      return messages.statusError(err.message);
    }
    const snap = ctrl.snapshot();
    if (snap) {
      return messages.statusShowing(currentRange, formatUpdatedTime(snap.generatedAt, formatLocale()));
    }
    return messages.statusReady(currentRange);
  });

  return (
    <div aria-busy={isBusy() ? "true" : undefined} class={cn("flex flex-col gap-4", props.class)}>
      <div role="status" aria-live="polite" class="sr-only">
        {statusAnnouncement()}
      </div>

      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="text-lg font-semibold tracking-tight text-foreground">{t().title}</h2>
          <p class="text-xs text-muted-foreground">{t().description}</p>
        </div>

        <div class="flex flex-wrap items-end gap-2">
          <Select
            label={t().timeRangeLabel}
            labelClass="sr-only"
            class="w-44"
            options={rangeOptions()}
            value={controller().range()}
            onChange={(value) => controller().setRange(value as UsageCostRange)}
          />
          <Button
            variant="outline"
            size="sm"
            class="h-9"
            disabled={isBusy()}
            onClick={() => void controller().refresh()}
          >
            <Show when={isBusy()} fallback={<IconRefresh size={14} />}>
              <Spinner size={14} label={t().refreshing} />
            </Show>
            {t().refresh}
          </Button>
        </div>
      </div>

      <Show when={controller().error()}>
        {(err) => (
          <Alert variant="destructive">
            <IconAlert size={16} />
            <AlertTitle>{t().loadErrorTitle}</AlertTitle>
            <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
              <span>{err().message}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={isBusy()}
                onClick={() => void controller().refresh()}
              >
                {t().retry}
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </Show>

      <Switch>
        <Match when={snapshot()}>
          {(snap) => {
            const budget = () => snap().budget;
            const unpriced = () => snap().totals.unpricedRequests ?? 0;
            const unreported = () => snap().totals.unreportedRequests ?? 0;

            return (
              <div class="@container flex flex-col gap-4">
                <Show
                  when={snap().totals.requests > 0}
                  fallback={
                    <EmptyState title={t().emptyTitle} description={t().emptyDescription} />
                  }
                >
                  <div class="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-4">
                    <MetricCard
                      label={t().estimatedSpend}
                      value={formatCostUsd(snap().totals.estimatedCostUsd, {
                        locale: formatLocale(),
                      })}
                      subtitle={
                        unpriced() > 0 ? t().partialEstimateSubtitle : t().configuredRatesSubtitle
                      }
                    />
                    <MetricCard
                      label={t().requests}
                      value={formatTokenCount(snap().totals.requests, {
                        compact: false,
                        locale: formatLocale(),
                      })}
                      subtitle={rangeLabel(controller().range(), t())}
                    />
                    <MetricCard
                      label={t().totalTokens}
                      value={formatTokenCount(snap().totals.totalTokens, {
                        locale: formatLocale(),
                      })}
                      subtitle={t().tokensInOut(
                        formatTokenCount(snap().totals.inputTokens, { locale: formatLocale() }),
                        formatTokenCount(snap().totals.outputTokens, { locale: formatLocale() }),
                      )}
                      title={t().totalTokensTitle(
                        formatTokenCount(snap().totals.totalTokens, {
                          compact: false,
                          locale: formatLocale(),
                        }),
                      )}
                    />
                    <MetricCard
                      label={t().cachedInput}
                      value={formatTokenCount(snap().totals.cachedInputTokens, {
                        locale: formatLocale(),
                      })}
                      subtitle={
                        snap().totals.cachedInputTokens === undefined
                          ? t().unavailable
                          : t().promptCacheHits
                      }
                    />
                  </div>
                </Show>

                <Show when={hasBudgetCaps(budget()) ? budget() : undefined}>
                  {(activeBudget) => (
                    <Card>
                      <CardHeader class="pb-3">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <div class="flex flex-col gap-1">
                            <CardTitle class="text-base">{t().budgetTitle}</CardTitle>
                            <CardDescription>{t().budgetDescription}</CardDescription>
                          </div>
                          <Badge
                            variant={activeBudget().mode === "warn" ? "warning" : "secondary"}
                          >
                            {activeBudget().mode === "warn"
                              ? t().budgetWarnOnly
                              : t().budgetEnforcing}
                          </Badge>
                        </div>
                      </CardHeader>
                      <CardContent class="flex flex-col gap-4">
                        <Show when={activeBudget().total}>
                          {(totalCap) => (
                            <BudgetCapRow label={t().budgetTotalSpend} cap={totalCap()} />
                          )}
                        </Show>
                        <For each={activeBudget().providers}>
                          {(providerCap) => (
                            <BudgetCapRow label={providerCap.provider} cap={providerCap} />
                          )}
                        </For>
                      </CardContent>
                    </Card>
                  )}
                </Show>

                <Show when={snap().totals.requests > 0}>
                  <Card>
                    <CardHeader class="pb-3">
                      <CardTitle class="text-base">{t().breakdownTitle}</CardTitle>
                      <CardDescription>{t().breakdownDescription}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Show
                        when={availableTabs().length > 0 && activeTabId()}
                        fallback={
                          <p class="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
                            {t().breakdownUnavailable}
                          </p>
                        }
                      >
                        {(currentTab) => (
                          <Tabs
                            value={currentTab()}
                            onChange={(val) => setSelectedTab(val as BreakdownTabId)}
                          >
                            <TabsList>
                              <For each={availableTabs()}>
                                {(tab) => <TabsTrigger value={tab.id}>{tab.label}</TabsTrigger>}
                              </For>
                            </TabsList>
                            <For each={availableTabs()}>
                              {(tab) => {
                                const sorted = createMemo(() => sortBreakdownRows(tab.rows));
                                return (
                                  <TabsContent value={tab.id}>
                                    <Show
                                      when={sorted().length > 0}
                                      fallback={
                                        <p class="py-4 text-sm text-muted-foreground">
                                          {t().breakdownEmpty}
                                        </p>
                                      }
                                    >
                                      <Table>
                                        <TableHeader>
                                          <TableRow>
                                            <TableHead>{tab.keyHeader}</TableHead>
                                            <TableHead class="text-right">
                                              {t().colRequests}
                                            </TableHead>
                                            <TableHead class="text-right">
                                              {t().colTokens}
                                            </TableHead>
                                            <TableHead class="text-right">
                                              {t().colEstSpend}
                                            </TableHead>
                                          </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                          <For each={sorted()}>
                                            {(row) => {
                                              const rowUnpriced = (): boolean =>
                                                (row.unpricedRequests ?? 0) > 0;
                                              return (
                                                <TableRow>
                                                  <TableCell
                                                    class={cn(
                                                      "font-mono text-xs",
                                                      row.key === null &&
                                                        "italic text-muted-foreground",
                                                    )}
                                                  >
                                                    {row.key === null ? t().unscoped : row.key}
                                                  </TableCell>
                                                  <TableCell class="text-right font-mono text-xs tabular-nums">
                                                    {formatTokenCount(row.requests, {
                                                      compact: false,
                                                      locale: formatLocale(),
                                                    })}
                                                  </TableCell>
                                                  <TableCell
                                                    class="text-right font-mono text-xs tabular-nums"
                                                    title={t().rowTokensTitle(
                                                      formatTokenCount(row.totalTokens, {
                                                        compact: false,
                                                        locale: formatLocale(),
                                                      }),
                                                      formatTokenCount(row.inputTokens, {
                                                        compact: false,
                                                        locale: formatLocale(),
                                                      }),
                                                      formatTokenCount(row.outputTokens, {
                                                        compact: false,
                                                        locale: formatLocale(),
                                                      }),
                                                    )}
                                                  >
                                                    {formatTokenCount(row.totalTokens, {
                                                      locale: formatLocale(),
                                                    })}
                                                  </TableCell>
                                                  <TableCell class="text-right font-mono text-xs tabular-nums">
                                                    {rowUnpriced()
                                                      ? `~${formatCostUsd(row.estimatedCostUsd, { locale: formatLocale() })}`
                                                      : formatCostUsd(row.estimatedCostUsd, {
                                                          locale: formatLocale(),
                                                        })}
                                                  </TableCell>
                                                </TableRow>
                                              );
                                            }}
                                          </For>
                                        </TableBody>
                                      </Table>
                                    </Show>
                                  </TabsContent>
                                );
                              }}
                            </For>
                          </Tabs>
                        )}
                      </Show>
                    </CardContent>
                  </Card>
                </Show>

                <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{t().footerConfiguredRates}</span>
                    <span>
                      {`${t().updated} `}
                      <time datetime={formatUpdatedIso(snap().generatedAt)}>
                        {formatUpdatedTime(snap().generatedAt, formatLocale())}
                      </time>
                    </span>
                  </div>
                  <Show when={unpriced() > 0 || unreported() > 0 || snap().truncated}>
                    <div class="flex flex-wrap items-center gap-1.5">
                      <Show when={unpriced() > 0}>
                        <Badge variant="warning">
                          {t().incompletePricingBadge(
                            formatTokenCount(unpriced(), {
                              compact: false,
                              locale: formatLocale(),
                            }),
                          )}
                        </Badge>
                      </Show>
                      <Show when={unreported() > 0}>
                        <Badge variant="secondary">
                          {t().unreportedTokensBadge(
                            formatTokenCount(unreported(), {
                              compact: false,
                              locale: formatLocale(),
                            }),
                          )}
                        </Badge>
                      </Show>
                      <Show when={snap().truncated}>
                        <Badge variant="warning">{t().historyTruncatedBadge}</Badge>
                      </Show>
                    </div>
                  </Show>
                </div>
              </div>
            );
          }}
        </Match>

        <Match when={controller().loading()}>
          <div class="@container flex flex-col gap-4">
            <div class="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-4">
              <Skeleton class="h-24 w-full" />
              <Skeleton class="h-24 w-full" />
              <Skeleton class="h-24 w-full" />
              <Skeleton class="h-24 w-full" />
            </div>
            <Card>
              <CardHeader>
                <Skeleton class="h-5 w-32" />
                <Skeleton class="h-4 w-56" />
              </CardHeader>
              <CardContent class="flex flex-col gap-2">
                <Skeleton class="h-9 w-full" />
                <Skeleton class="h-9 w-full" />
                <Skeleton class="h-9 w-full" />
              </CardContent>
            </Card>
          </div>
        </Match>
      </Switch>
    </div>
  );
}
