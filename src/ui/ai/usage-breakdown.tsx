import { createMemo, createSignal, For, Show, type JSX } from "solid-js";
import type { UsageSnapshotRow } from "../../chat/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../primitives/table.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs.js";
import { BlockCaption } from "./capability-block.js";
import { formatCostUsd, formatTokenCount } from "./format-usage.js";
import { UsageBlock, useBlockUsage, type UsageBlockProps } from "./usage-block.js";

/** Props for {@link UsageBreakdown}. */
export type UsageBreakdownProps = UsageBlockProps;

type Dimension = "providers" | "models" | "scopes";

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

function BreakdownTable(props: { keyHeader: string; rows: readonly UsageSnapshotRow[] }): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const sorted = createMemo(() => sortBreakdownRows(props.rows));
  const exact = (value: number): string => formatTokenCount(value, { compact: false, locale: ui.formatLocale() });
  const numeric = "text-right font-mono text-xs tabular-nums";
  return (
    <Show when={sorted().length > 0} fallback={<p class="py-4 text-sm text-muted-foreground">{t().breakdownEmpty}</p>}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{props.keyHeader}</TableHead>
            <TableHead class="text-right">{t().colRequests}</TableHead>
            <TableHead class="text-right">{t().colTokens}</TableHead>
            <TableHead class="text-right">{t().colEstSpend}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <For each={sorted()}>
            {(row) => (
              <TableRow>
                <TableCell class={cn("font-mono text-xs", row.key === null && "italic text-muted-foreground")}>
                  {row.key ?? t().unscoped}
                </TableCell>
                <TableCell class={numeric}>{exact(row.requests)}</TableCell>
                <TableCell
                  class={numeric}
                  title={t().rowTokensTitle(exact(row.totalTokens), exact(row.inputTokens), exact(row.outputTokens))}
                >
                  {formatTokenCount(row.totalTokens, { locale: ui.formatLocale() })}
                </TableCell>
                <TableCell class={numeric}>
                  {(row.unpricedRequests ?? 0) > 0 ? "~" : ""}
                  {formatCostUsd(row.estimatedCostUsd, { locale: ui.formatLocale() })}
                </TableCell>
              </TableRow>
            )}
          </For>
        </TableBody>
      </Table>
    </Show>
  );
}

/**
 * Lists requests, tokens and estimated spend by provider, model and scope, the most expensive first.
 *
 * @remarks Shows only the dimensions that the usage ledger records.
 * @example
 * ```tsx
 * import { UsageBreakdown, createUsageCost } from "@pelen/kit/ui";
 *
 * export function Breakdown() {
 *   const usage = createUsageCost({ apiBase: "/api" });
 *   return <UsageBreakdown usage={usage} />;
 * }
 * ```
 */
export function UsageBreakdown(props: UsageBreakdownProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().usage;
  const usage = useBlockUsage(props);
  // Lives here, so another time range keeps the chosen tab.
  const [chosen, setChosen] = createSignal<Dimension>("providers");
  return (
    <UsageBlock usage={usage} label={t().breakdownTitle} class={props.class}>
      {(snapshot) => {
        const rows = (dimension: Dimension) =>
          ({ providers: snapshot().byProvider, models: snapshot().byModel, scopes: snapshot().byScope })[dimension];
        const names = (dimension: Dimension) => ({
          providers: { tab: t().tabProviders, header: t().colProvider },
          models: { tab: t().tabModels, header: t().colModel },
          scopes: { tab: t().tabScopes, header: t().colScope },
        })[dimension];
        const dimensions = createMemo(() =>
          (["providers", "models", "scopes"] as const).filter((dimension) => rows(dimension) !== undefined),
        );
        const current = () => (dimensions().includes(chosen()) ? chosen() : dimensions()[0]);
        return (
          <>
            <BlockCaption label={t().breakdownTitle} />
            <Show
              when={dimensions().length > 0}
              fallback={<p class="text-sm text-muted-foreground">{t().breakdownUnavailable}</p>}
            >
              <Tabs value={current()} onChange={(dimension) => setChosen(dimension as Dimension)}>
                <TabsList>
                  <For each={dimensions()}>
                    {(dimension) => <TabsTrigger value={dimension}>{names(dimension).tab}</TabsTrigger>}
                  </For>
                </TabsList>
                <For each={dimensions()}>
                  {(dimension) => (
                    <TabsContent value={dimension}>
                      <BreakdownTable keyHeader={names(dimension).header} rows={rows(dimension) ?? []} />
                    </TabsContent>
                  )}
                </For>
              </Tabs>
            </Show>
          </>
        );
      }}
    </UsageBlock>
  );
}
