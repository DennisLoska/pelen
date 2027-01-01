import { createMemo, For, Show, type JSX } from "solid-js";
import type {
  AiCapability,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
} from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi, type PelenUiAiSettingsMessages } from "../i18n/index.js";
import { Badge } from "../primitives/badge.js";
import { CapabilityBlock, SettingsBlock } from "./capability-block.js";
import type { AiSettingsController } from "./create-ai-settings.js";
import { formatCostUsd, formatTokenCount } from "./format-usage.js";
import { RouteProblem, type RouteStatus } from "./route-status.js";
import { useBlockSettings } from "./settings-context.js";

/** Detail that {@link ProviderStatusList} can show. */
export type ProviderStatusField = "state" | "usage" | "limits";

/** Props for {@link ProviderStatusList}. */
export interface ProviderStatusListProps {
  /**
   * Lists only the providers that can serve this AI Capability, in ladder order.
   * @default undefined
   * Lists every registered provider.
   */
  capability?: AiCapability;
  /** Details to show, next to the name. @default ["state", "usage", "limits"] */
  fields?: readonly ProviderStatusField[];
  /**
   * Settings to use instead of those of the nearest {@link AiSettingsProvider}. Read once.
   * @default undefined
   */
  settings?: AiSettingsController;
  /** Additional classes merged onto the root element. */
  class?: string;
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
    exceeded,
    warning,
  };
}

/** Estimated cost of one provider against its budget. */
function ProviderUsage(props: { name: string; usage: AiProviderUsage }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const progress = () => computeBudgetProgress(props.usage);
  const cost = (amount: number): string => formatCostUsd(amount, { locale: ui.formatLocale() });
  return (
    <div class="grid gap-1">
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
          {hasConfiguredCap(props.usage)
            ? `${cost(props.usage.estimatedCostUsd)} / ${cost(props.usage.capUsd!)}`
            : cost(props.usage.estimatedCostUsd)}
        </span>
        <Show when={progress().exceeded}>
          <Badge variant="destructive">{t().capExceeded}</Badge>
        </Show>
      </div>
      <Show when={progress().showBar}>
        <div
          role="progressbar"
          aria-label={t().budgetUsageAria(props.name)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress().percent}
          class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            class={cn(
              "h-full rounded-full transition-all motion-reduce:transition-none",
              progress().exceeded ? "bg-destructive" : progress().warning ? "bg-warning" : "bg-primary",
            )}
            style={{ width: `${progress().percent}%` }}
          />
        </div>
      </Show>
    </div>
  );
}

/** Availability of one provider. */
function ProviderState(props: { status: RouteStatus }): JSX.Element {
  const ui = usePelenUi();
  return (
    <Show when={props.status.state !== "ready" || props.status.loaded === false} fallback={
      <span class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden="true" class="size-2 rounded-full bg-success" />
        {ui.messages().aiSettings.providerStateReady}
      </span>
    }>
      <RouteProblem status={props.status} />
    </Show>
  );
}

const ALL_FIELDS: readonly ProviderStatusField[] = ["state", "usage", "limits"];

/**
 * Lists AI providers with their availability, estimated cost and remaining rate limits.
 *
 * @example
 * ```tsx
 * import { AiSettingsProvider, ProviderStatusList } from "@pelen/kit/ui";
 *
 * const view = (
 *   <AiSettingsProvider>
 *     <ProviderStatusList />
 *     <ProviderStatusList capability="image" fields={["state"]} />
 *   </AiSettingsProvider>
 * );
 * ```
 */
export function ProviderStatusList(props: ProviderStatusListProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiSettings;
  const settings = useBlockSettings(props);
  const fields = createMemo(() => new Set(props.fields ?? ALL_FIELDS));
  /** Usage and limits belong to a provider, its state can differ per capability. */
  const rows = createMemo(() => {
    const all = settings.snapshot()?.providers ?? [];
    if (props.capability === undefined) {
      return all.map((provider) => ({ provider, status: provider as RouteStatus }));
    }
    const state = settings.capability(props.capability).state();
    const order = state?.routes.map((route) => route.provider) ?? [];
    const rank = (id: string): number => (order.includes(id) ? order.indexOf(id) : order.length);
    return [...(state?.providers ?? [])]
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map((entry) => ({
        provider: { ...all.find(({ id }) => id === entry.id), ...entry } satisfies AiProviderStatus,
        status: entry as RouteStatus,
      }));
  });
  const ids = createMemo(() => rows().map(({ provider }) => provider.id));
  const label = (): string =>
    props.capability === undefined ? t().providersTitle : ui.messages().aiCapabilities.providers(props.capability);

  const list = (): JSX.Element => (
    <ul role="list" aria-label={label()} class="divide-y divide-border">
      <For each={ids()}>
        {(id) => (
          <Show when={rows().find(({ provider }) => provider.id === id)}>
            {(row) => {
              const provider = () => row().provider;
              const name = () => provider().label ?? id;
              const chips = () => {
                const limits = provider().rateLimits;
                return fields().has("limits") && limits ? buildRateLimitChips(limits, t(), ui.formatLocale()) : [];
              };
              return (
                <li class="grid gap-1.5 py-2.5 text-sm first:pt-0 last:pb-0">
                  <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span class="min-w-0 break-words font-medium text-foreground">{name()}</span>{" "}
                    <Show when={fields().has("state")}>
                      <ProviderState status={row().status} />
                    </Show>
                  </div>
                  <Show when={fields().has("usage") ? provider().usage : undefined}>
                    {(usage) => <ProviderUsage name={name()} usage={usage()} />}
                  </Show>
                  <Show when={chips().length > 0}>
                    <p class="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs text-muted-foreground">
                      <For each={chips()}>{(chip) => <span>{chip}</span>}</For>
                    </p>
                  </Show>
                </li>
              );
            }}
          </Show>
        )}
      </For>
    </ul>
  );

  return (
    <Show
      when={props.capability}
      fallback={
        <SettingsBlock settings={settings} label={label()} class={props.class}>
          {list()}
        </SettingsBlock>
      }
    >
      {(capability) => (
        <CapabilityBlock capability={capability()} settings={settings} label={label()} class={props.class}>
          {list()}
        </CapabilityBlock>
      )}
    </Show>
  );
}
