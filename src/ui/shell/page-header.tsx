import { children, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { hasResolvedContent } from "./nav-utils.js";

/** Layout presentation variant for {@link PageHeader}. */
export type PageHeaderVariant = "default" | "flush";

/** Props for {@link PageHeader}. */
export interface PageHeaderProps {
  /** Primary page heading rendered inside `<h1>`. */
  title: JSX.Element;
  /** Optional supporting description rendered beneath the title. */
  description?: JSX.Element;
  /** Optional action controls aligned to the right of the header. */
  actions?: JSX.Element;
  /**
   * Visual container style:
   * - `"default"` (default): padded page-interior heading with bottom divider.
   * - `"flush"`: full-width edge-to-edge header band aligned with {@link AppHeader} horizontal padding (`px-4 md:px-6`).
   * @default "default"
   */
  variant?: PageHeaderVariant;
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
  const [local] = splitProps(props, ["title", "description", "actions", "variant", "class"]);
  const description = children(() => local.description);
  const actions = children(() => local.actions);
  const isFlush = () => local.variant === "flush";

  return (
    <div
      class={cn(
        "flex w-full flex-col gap-3 border-b border-border sm:flex-row sm:flex-wrap sm:items-center sm:justify-between",
        isFlush() ? "shrink-0 bg-card/40 px-4 py-4 md:px-6" : "pb-4",
        local.class,
      )}
    >
      <div class="min-w-0 flex-1 space-y-1">
        <h1 class="text-2xl font-semibold tracking-tight text-foreground">{local.title}</h1>
        <Show when={hasResolvedContent(description())}>
          <p class="text-sm text-muted-foreground">{description()}</p>
        </Show>
      </div>
      <Show when={hasResolvedContent(actions())}>
        <div class="flex max-w-full flex-wrap items-center gap-2">{actions()}</div>
      </Show>
    </div>
  );
}
