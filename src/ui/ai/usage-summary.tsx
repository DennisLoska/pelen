import { Show, type JSX } from "solid-js";
import type { UsageSnapshot } from "../../chat/index.js";
import { usePelenUi } from "../i18n/index.js";
import { Badge } from "../primitives/badge.js";
import { EmptyState } from "../primitives/empty-state.js";
import { formatUpdatedTime, rangeLabel } from "./format-usage-range.js";
import { formatCostUsd, formatTokenCount } from "./format-usage.js";
import { UsageBlock, useBlockUsage, type UsageBlockProps } from "./usage-block.js";

/** Props for {@link UsageSummary}. */
export type UsageSummaryProps = UsageBlockProps;

function Figure(props: { label: string; value: string; note: string; title?: string }): JSX.Element {
  return (
    <div class="grid min-w-0 content-start gap-0.5" title={props.title}>
      <dt class="text-xs text-muted-foreground">{props.label}</dt>
      <dd class="text-2xl font-semibold tracking-tight text-foreground tabular-nums">{props.value}</dd>
      <dd class="text-xs text-muted-foreground">{props.note}</dd>
    </div>
  );
}

/** When the figures were computed, and what they leave out. */
function Footnotes(props: { snapshot: UsageSnapshot }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const count = (value: number): string => formatTokenCount(value, { compact: false, locale: ui.formatLocale() });
  const updated = () => new Date(props.snapshot.generatedAt);
  const unpriced = () => props.snapshot.totals.unpricedRequests ?? 0;
  const unreported = () => props.snapshot.totals.unreportedRequests ?? 0;
  return (
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      <span>{t().footerConfiguredRates}</span>
      <span>
        {`${t().updated} `}
        <time datetime={Number.isNaN(updated().getTime()) ? undefined : updated().toISOString()}>
          {formatUpdatedTime(props.snapshot.generatedAt, ui.formatLocale())}
        </time>
      </span>
      <Show when={unpriced() > 0}>
        <Badge variant="warning">{t().incompletePricingBadge(count(unpriced()))}</Badge>
      </Show>
      <Show when={unreported() > 0}>
        <Badge variant="secondary">{t().unreportedTokensBadge(count(unreported()))}</Badge>
      </Show>
      <Show when={props.snapshot.truncated}>
        <Badge variant="warning">{t().historyTruncatedBadge}</Badge>
      </Show>
    </div>
  );
}

/**
 * Shows the estimated spend, requests, tokens and cached input of the chosen time range, and what the
 * estimate leaves out.
 *
 * @example
 * ```tsx
 * import { UsageSummary, createUsageCost } from "@pelen/kit/ui";
 *
 * export function Usage() {
 *   const usage = createUsageCost({ apiBase: "/api" });
 *   return <UsageSummary usage={usage} />;
 * }
 * ```
 */
export function UsageSummary(props: UsageSummaryProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const usage = useBlockUsage(props);
  const tokens = (value: number | undefined, compact = true): string =>
    formatTokenCount(value, { compact, locale: ui.formatLocale() });
  return (
    <UsageBlock usage={usage} label={t().title} class={props.class}>
      {(snapshot) => {
        const totals = () => snapshot().totals;
        return (
          <>
            <Show
              when={totals().requests > 0}
              fallback={<EmptyState title={t().emptyTitle} description={t().emptyDescription} />}
            >
              <dl class="grid grid-cols-1 gap-x-6 gap-y-4 @xs:grid-cols-2 @3xl:grid-cols-4">
                <Figure
                  label={t().estimatedSpend}
                  value={formatCostUsd(totals().estimatedCostUsd, { locale: ui.formatLocale() })}
                  note={(totals().unpricedRequests ?? 0) > 0 ? t().partialEstimateSubtitle : t().configuredRatesSubtitle}
                />
                <Figure
                  label={t().requests}
                  value={tokens(totals().requests, false)}
                  note={rangeLabel(usage.range(), t())}
                />
                <Figure
                  label={t().totalTokens}
                  value={tokens(totals().totalTokens)}
                  note={t().tokensInOut(tokens(totals().inputTokens), tokens(totals().outputTokens))}
                  title={t().totalTokensTitle(tokens(totals().totalTokens, false))}
                />
                <Figure
                  label={t().cachedInput}
                  value={tokens(totals().cachedInputTokens)}
                  note={totals().cachedInputTokens === undefined ? t().unavailable : t().promptCacheHits}
                />
              </dl>
            </Show>
            <Footnotes snapshot={snapshot()} />
          </>
        );
      }}
    </UsageBlock>
  );
}
