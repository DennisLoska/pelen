import { children, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link PageHeader}. */
export interface PageHeaderProps {
  /** Primary page heading rendered inside `<h1>`. */
  title: JSX.Element;
  /** Optional supporting description rendered beneath the title. */
  description?: JSX.Element;
  /** Optional action controls aligned to the right of the header. */
  actions?: JSX.Element;
  /** Additional classes merged onto the header container. */
  class?: string;
}

/**
 * Page-level heading with an optional description and right-aligned actions.
 *
 * @example
 * ```tsx
 * import { Button, PageHeader } from "@pelen/kit/ui";
 *
 * export function SettingsHeader() {
 *   return (
 *     <PageHeader
 *       title="AI settings"
 *       description="Choose which model answers your users."
 *       actions={<Button size="sm">Save</Button>}
 *     />
 *   );
 * }
 * ```
 */
export function PageHeader(props: PageHeaderProps): JSX.Element {
  const [local] = splitProps(props, ["title", "description", "actions", "class"]);
  const description = children(() => local.description);
  const actions = children(() => local.actions);
  return (
    <div
      class={cn(
        "flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between",
        local.class,
      )}
    >
      <div class="min-w-0 space-y-1">
        <h1 class="text-2xl font-semibold tracking-tight text-foreground">{local.title}</h1>
        <Show when={description()}>
          <p class="text-sm text-muted-foreground">{description()}</p>
        </Show>
      </div>
      <Show when={actions()}>
        <div class="flex shrink-0 items-center gap-2">{actions()}</div>
      </Show>
    </div>
  );
}
