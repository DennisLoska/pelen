import { Badge, EmptyState, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@pelen/kit/ui";
import { For, Show, type JSX } from "solid-js";
import type { ApiProp } from "../registry/content.js";

export interface PropsTableProps {
  /** Extracted props from `site/generated/api.json`. */
  props: ApiProp[];
  /** Interface name shown in the empty state. */
  interfaceName: string;
}

/** Inline-code rendering for prop descriptions (backtick spans only; everything else is text). */
function InlineCode(props: { text: string }): JSX.Element {
  const parts = () => props.text.split(/(`[^`]+`)/g).filter(Boolean);
  return (
    <For each={parts()}>
      {(part) =>
        part.startsWith("`") && part.endsWith("`") ? (
          <code class="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground">{part.slice(1, -1)}</code>
        ) : (
          part
        )
      }
    </For>
  );
}

/** Props reference table for one component, generated from its TypeScript interface. */
export function PropsTable(props: PropsTableProps): JSX.Element {
  return (
    <Show
      when={props.props.length > 0}
      fallback={
        <EmptyState
          class="rounded-xl border border-dashed border-border"
          title="No component-specific props"
          description={
            <InlineCode
              text={`${props.interfaceName} only forwards native attributes. Run \`npm run site:build\` if you expected a table here.`}
            />
          }
        />
      }
    >
      <div class="min-w-0 overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead class="w-[22%]">Prop</TableHead>
              <TableHead class="w-[30%]">Type</TableHead>
              <TableHead class="w-[14%]">Default</TableHead>
              <TableHead>Description</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <For each={props.props}>
              {(prop) => (
                <TableRow>
                  <TableCell class="align-top">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <code class="font-mono text-[13px] font-medium text-primary">{prop.name}</code>
                      <Show when={prop.required}>
                        <Badge variant="outline" class="px-1.5 py-0 text-[10px]">
                          required
                        </Badge>
                      </Show>
                    </div>
                  </TableCell>
                  <TableCell class="align-top">
                    <code class="break-words font-mono text-[12px] text-muted-foreground">{prop.type}</code>
                  </TableCell>
                  <TableCell class="align-top">
                    <Show when={prop.default} fallback={<span class="text-muted-foreground">—</span>}>
                      {(value) => <code class="font-mono text-[12px] text-foreground">{value()}</code>}
                    </Show>
                  </TableCell>
                  <TableCell class="align-top text-sm text-muted-foreground">
                    <Show when={prop.description} fallback="—">
                      {(description) => <InlineCode text={description()} />}
                    </Show>
                  </TableCell>
                </TableRow>
              )}
            </For>
          </TableBody>
        </Table>
      </div>
    </Show>
  );
}
