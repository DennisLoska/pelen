import { children, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link EmptyState}. */
export interface EmptyStateProps extends Omit<JSX.HTMLAttributes<HTMLDivElement>, "title"> {
  /** Decorative icon shown above the title. */
  icon?: JSX.Element;
  /** Heading describing the empty condition. */
  title: JSX.Element;
  /** Supporting text explaining what to do next. */
  description?: JSX.Element;
  /** Call-to-action element (for example a {@link Button}). */
  action?: JSX.Element;
  /** Additional classes merged onto the container. */
  class?: string;
}

/**
 * Centered placeholder for views with no content yet.
 *
 * @example
 * ```tsx
 * import { Button, EmptyState, IconMessage } from "@pelen/kit/ui";
 *
 * export function NoChats() {
 *   return (
 *     <EmptyState
 *       icon={<IconMessage size={24} />}
 *       title="No conversations yet"
 *       description="Start a chat to see it here."
 *       action={<Button size="sm">New chat</Button>}
 *     />
 *   );
 * }
 * ```
 */
export function EmptyState(props: EmptyStateProps): JSX.Element {
  const [local, rest] = splitProps(props, ["icon", "title", "description", "action", "class"]);
  const icon = children(() => local.icon);
  const description = children(() => local.description);
  const action = children(() => local.action);
  return (
    <div
      class={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border p-8 text-center",
        local.class,
      )}
      {...rest}
    >
      <Show when={icon()}>
        <div
          class="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"
          aria-hidden="true"
        >
          {icon()}
        </div>
      </Show>
      <h3 class="text-lg font-semibold text-foreground">{local.title}</h3>
      <Show when={description()}>
        <p class="max-w-sm text-sm text-muted-foreground">{description()}</p>
      </Show>
      <Show when={action()}>
        <div class="mt-2 flex items-center gap-2">{action()}</div>
      </Show>
    </div>
  );
}
