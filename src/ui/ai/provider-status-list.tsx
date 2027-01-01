import { createMemo, For, Show, type JSX } from "solid-js";
import type { AiProviderRateLimits, AiProviderStatus, AiProviderUsage } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi, type PelenUiAiSettingsMessages } from "../i18n/index.js";
import { IconRefresh } from "../icons.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Spinner } from "../primitives/spinner.js";
import { formatCostUsd, formatTokenCount } from "./format-usage.js";

/** Props for {@link ProviderStatusList}. */
export interface ProviderStatusListProps {
  /** Provider readiness records reported by the AI Settings Snapshot. */
  providers: readonly AiProviderStatus[];
  /** Provider IDs in the order to show them; other providers follow. */
  ladder?: readonly string[];
  /** Optional callback for the "Refresh" button. */
  onRefresh?: () => void | Promise<void>;
  /** Disables the refresh button and displays a spinner while refreshing. */
  refreshing?: boolean;
  /** Additional classes merged onto the root container. */
  class?: string;
}

/**
 * Formats an ISO Cooldown timestamp as local `HH:MM`, falling back to the raw string if invalid.
 *
 * @param iso - ISO 8601 timestamp, such as a provider's `cooldownUntil`.
 * @param locale - Optional BCP-47 locale tag passed to `Intl.DateTimeFormat`; defaults to the runtime locale.
 * @returns The local hour and minute in the requested or runtime locale, or `iso` unchanged when it does not parse.
 * @example
 * ```ts
 * import { formatCooldownTime } from "@pelen/kit/ui";
 *
 * formatCooldownTime("2026-12-10T14:30:00Z", "de"); // "14:30" (in UTC)
 * formatCooldownTime("soon"); // "soon"
 * ```
 */
export function formatCooldownTime(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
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

function formatCredits(
  credits: number,
  messages: PelenUiAiSettingsMessages,
  locale?: string,
): string {
  let formatted: string;
  if (!locale) {
    formatted = Number.isInteger(credits) ? String(credits) : credits.toFixed(2);
  } else {
    try {
      formatted = new Intl.NumberFormat(locale, {
        minimumFractionDigits: Number.isInteger(credits) ? 0 : 2,
        maximumFractionDigits: Number.isInteger(credits) ? 0 : 2,
      }).format(credits);
    } catch {
      formatted = Number.isInteger(credits) ? String(credits) : credits.toFixed(2);
    }
  }
  return messages.credits(formatted, credits);
}

function buildRateLimitChips(
  limits: AiProviderRateLimits,
  messages: PelenUiAiSettingsMessages,
  locale?: string,
): string[] {
  const chips: string[] = [];
  if (limits.remainingRequests !== undefined) {
    chips.push(
      messages.rateLimitRequests(
        Math.round(limits.remainingRequests),
        limits.limitRequests !== undefined ? Math.round(limits.limitRequests) : undefined,
      ),
    );
  }
  if (limits.remainingTokens !== undefined) {
    chips.push(
      messages.rateLimitTokens(
        formatTokenCount(limits.remainingTokens, { locale }),
        limits.limitTokens !== undefined
          ? formatTokenCount(limits.limitTokens, { locale })
          : undefined,
      ),
    );
  }
  if (limits.remainingCredits !== undefined) {
    chips.push(formatCredits(limits.remainingCredits, messages, locale));
  }
  if (limits.balanceUsd !== undefined) {
    chips.push(messages.balance(formatCostUsd(limits.balanceUsd, { locale })));
  }
  return chips;
}

function hasConfiguredCap(usage: AiProviderUsage): boolean {
  return usage.capUsd !== undefined && Number.isFinite(usage.capUsd) && usage.capUsd >= 0;
}

function computeBudgetProgress(usage: AiProviderUsage): {
  showBar: boolean;
  percent: number;
  widthPercent: number;
  exceeded: boolean;
  warning: boolean;
} {
  const hasCap = hasConfiguredCap(usage);
  const hasUtilization = usage.utilization !== undefined && Number.isFinite(usage.utilization);
  const showBar = hasCap || hasUtilization;
  const zeroCapExceeded =
    hasCap && usage.capUsd === 0 && (usage.estimatedCostUsd > 0 || usage.exceeded === true);
  const rawRatio = zeroCapExceeded
    ? 1
    : hasUtilization
      ? usage.utilization!
      : hasCap
        ? usage.capUsd === 0
          ? 0
          : usage.estimatedCostUsd / usage.capUsd!
        : 0;
  const safeRatio = Number.isFinite(rawRatio) ? Math.max(0, rawRatio) : 0;
  const rawPercent = Math.round(safeRatio * 100);
  const clampedPercent = Math.min(100, rawPercent);
  const exceeded = usage.exceeded === true || zeroCapExceeded || safeRatio >= 1;
  const warning = !exceeded && safeRatio >= 0.8;
  return {
    showBar,
    percent: clampedPercent,
    widthPercent: clampedPercent,
    exceeded,
    warning,
  };
}

/** Internal refresh button shared by {@link ProviderStatusList} and the Providers card header. */
export function ProviderRefreshButton(props: {
  onRefresh: () => void | Promise<void>;
  refreshing?: boolean;
}): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={t().refresh}
      disabled={props.refreshing}
      onClick={() => void props.onRefresh()}
    >
      <Show when={props.refreshing} fallback={<IconRefresh size={14} />}>
        <Spinner size={14} label={t().refreshing} />
      </Show>
      {t().refresh}
    </Button>
  );
}

/**
 * Displays AI providers in ladder order with readiness, usage, rate-limit, and Cooldown badges.
 *
 * @example
 * ```tsx
 * import { ProviderStatusList } from "@pelen/kit/ui";
 * import type { AiSettingsSnapshot } from "@pelen/kit/chat";
 *
 * declare const snapshot: AiSettingsSnapshot;
 *
 * const view = <ProviderStatusList providers={snapshot.providers} ladder={["anthropic", "openai"]} />;
 * ```
 */
export function ProviderStatusList(props: ProviderStatusListProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const formatLocale = () => ui.formatLocale();
  const sortedProviders = createMemo(() => {
    const ladderOrder = new Map<string, number>();
    props.ladder?.forEach((id, index) => {
      if (!ladderOrder.has(id)) {
        ladderOrder.set(id, index);
      }
    });
    return props.providers
      .map((provider, originalIndex) => ({
        provider,
        originalIndex,
        rank: ladderOrder.get(provider.id) ?? Number.POSITIVE_INFINITY,
      }))
      .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.originalIndex - b.originalIndex))
      .map((entry) => entry.provider);
  });

  return (
    <div class={cn("flex flex-col gap-3", props.class)}>
      <Show when={props.onRefresh}>
        {(onRefresh) => (
          <div class="flex justify-end">
            <ProviderRefreshButton
              onRefresh={onRefresh()}
              refreshing={props.refreshing}
            />
          </div>
        )}
      </Show>

      <ul class="divide-y divide-border rounded-md border border-border">
        <For each={sortedProviders()}>
          {(provider) => {
            const chips = (): string[] =>
              provider.rateLimits ? buildRateLimitChips(provider.rateLimits, t(), formatLocale()) : [];
            const hasDetails = (): boolean => provider.usage !== undefined || chips().length > 0;

            return (
              <li class="flex flex-col gap-2 px-3 py-2.5 text-sm">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div class="flex min-w-0 flex-col">
                    <span class="truncate font-medium text-foreground">
                      {provider.label ?? provider.id}
                    </span>{" "}
                    <Show when={provider.label && provider.label !== provider.id}>
                      <span class="truncate font-mono text-xs text-muted-foreground">
                        {provider.id}
                      </span>
                    </Show>
                  </div>
                  <div class="flex flex-wrap items-center gap-2">
                    <Show when={provider.state === "ready"}>
                      <Badge variant="success">{t().providerStateReady}</Badge>
                    </Show>
                    <Show when={provider.state === "cooldown"}>
                      <Badge variant="warning">{t().providerStateCooldown}</Badge>
                      <Show when={provider.cooldownUntil}>
                        {(until) => (
                          <span class="text-xs text-muted-foreground">
                            {`${t().cooldownUntil} `}
                            <time datetime={until()}>
                              {formatCooldownTime(until(), formatLocale())}
                            </time>
                          </span>
                        )}
                      </Show>
                    </Show>
                    <Show when={provider.state === "unconfigured"}>
                      <Badge variant="outline">{t().providerStateUnconfigured}</Badge>
                    </Show>
                  </div>
                </div>

                <Show when={hasDetails()}>
                  <div class="flex flex-col gap-2">
                    <Show when={provider.usage}>
                      {(usage) => {
                        const progress = () => computeBudgetProgress(usage());
                        return (
                          <div class="flex flex-col gap-1">
                            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span
                                class={cn(
                                  "font-mono",
                                  progress().exceeded
                                    ? "font-medium text-destructive"
                                    : progress().warning
                                      ? "font-medium text-warning"
                                      : "text-muted-foreground",
                                )}
                              >
                                {hasConfiguredCap(usage())
                                  ? `${formatCostUsd(usage().estimatedCostUsd, { locale: formatLocale() })} / ${formatCostUsd(usage().capUsd!, { locale: formatLocale() })}`
                                  : formatCostUsd(usage().estimatedCostUsd, { locale: formatLocale() })}
                              </span>
                              <Show when={progress().exceeded}>
                                <Badge variant="destructive">{t().capExceeded}</Badge>
                              </Show>
                            </div>
                            <Show when={progress().showBar}>
                              <div
                                role="progressbar"
                                aria-label={t().budgetUsageAria(provider.label ?? provider.id)}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={progress().percent}
                                class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                              >
                                <div
                                  class={cn(
                                    "h-full rounded-full transition-all",
                                    progress().exceeded
                                      ? "bg-destructive"
                                      : progress().warning
                                        ? "bg-warning"
                                        : "bg-primary",
                                  )}
                                  style={{ width: `${progress().widthPercent}%` }}
                                />
                              </div>
                            </Show>
                          </div>
                        );
                      }}
                    </Show>

                    <Show when={chips().length > 0}>
                      <div class="flex flex-wrap items-center gap-1.5">
                        <For each={chips()}>
                          {(chip) => (
                            <span class="inline-flex items-center rounded-md border border-border bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                              {chip}
                            </span>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                </Show>
              </li>
            );
          }}
        </For>
      </ul>
    </div>
  );
}
