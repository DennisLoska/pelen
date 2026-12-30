import { useCollapsibleContext } from "@kobalte/core/collapsible";
import { children, createEffect, createSignal, on, Show, untrack, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { IconChevronDown } from "../icons.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../primitives/card.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../primitives/collapsible.js";
import { hasResolvedContent } from "../shell/nav-utils.js";
import { syncVisibleTabPanels } from "./provider-model-tabs.js";

/**
 * Shared appearance and collapsible-disclosure configuration for settings cards such as
 * {@link ModelManager}, {@link FallbackLadderEditor}, {@link VoiceSettingsCard}, and cards
 * rendered inside {@link AiSettingsPanel} and {@link ChatSettingsPanel}.
 */
export interface SettingsCardConfig {
  /**
   * Enables a header disclosure trigger that expands and collapses the card body.
   * @default false
   */
  collapsible?: boolean;
  /**
   * Initial open state when `collapsible` is `true` and uncontrolled.
   * @default true
   */
  defaultOpen?: boolean;
  /**
   * Controlled open state when `collapsible` is `true`.
   * @default undefined
   */
  open?: boolean;
  /** Called when a collapsible card expands or collapses. */
  onOpenChange?: (open: boolean) => void;
  /**
   * Custom card title replacing the default localized heading.
   * @default undefined
   */
  title?: JSX.Element;
  /**
   * Custom card description replacing the default localized description.
   * Pass `null` or `false` to hide the default description.
   * @default undefined
   */
  description?: JSX.Element;
  /**
   * Custom actions rendered in the header alongside any built-in header controls.
   * @default undefined
   */
  headerActions?: JSX.Element;
  /**
   * Additional classes merged onto the root {@link Card}.
   * @default undefined
   */
  class?: string;
  /**
   * Additional classes merged onto {@link CardContent}.
   * @default undefined
   */
  contentClass?: string;
}

/** Internal props for {@link SettingsCard}. */
export interface SettingsCardProps extends SettingsCardConfig {
  /** Default localized card title used when `title` is omitted. */
  defaultTitle: JSX.Element;
  /** Default localized card description used when `description` is omitted. */
  defaultDescription?: JSX.Element;
  /** Built-in header actions (such as Refresh buttons or status badges). */
  builtInActions?: JSX.Element;
  /** Default classes applied to the root {@link Card} before `class`. */
  defaultClass?: string;
  /** Classes applied to {@link CardHeader}. */
  headerClass?: string;
  /** Default classes applied to {@link CardContent} before `contentClass`. */
  defaultContentClass?: string;
  /** Optional live status region kept outside collapsible content so announcements work while collapsed. */
  liveRegion?: JSX.Element;
  /** Card body rendered inside {@link CardContent}. */
  children?: JSX.Element;
}

function SettingsCardChevron(): JSX.Element {
  const context = useCollapsibleContext();
  return (
    <IconChevronDown
      size={16}
      aria-hidden="true"
      class={cn(
        "shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
        !context.isOpen() && "-rotate-90",
      )}
    />
  );
}

interface SettingsCardBodyProps {
  defaultContentClass?: string;
  contentClass?: string;
  children?: JSX.Element;
}

function SettingsCardBody(props: SettingsCardBodyProps): JSX.Element {
  const context = useCollapsibleContext();
  let contentEl: HTMLDivElement | undefined;

  createEffect(
    on(
      () => context.isOpen(),
      (open, wasOpen) => {
        if (open && wasOpen === false) {
          queueMicrotask(() => {
            if (context.isOpen()) {
              syncVisibleTabPanels(contentEl);
            }
          });
        }
      },
      { defer: true },
    ),
  );

  return (
    <CollapsibleContent ref={(el) => { contentEl = el; }}>
      <CardContent class={cn(props.defaultContentClass, props.contentClass)}>
        {props.children}
      </CardContent>
    </CollapsibleContent>
  );
}

interface CollapsibleSettingsCardProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  headerClass?: string;
  defaultContentClass?: string;
  contentClass?: string;
  title: JSX.Element;
  description: JSX.Element;
  hasDescription: boolean;
  builtInActions: JSX.Element;
  customActions: JSX.Element;
  hasActions: boolean;
  children?: JSX.Element;
}

function CollapsibleSettingsCard(props: CollapsibleSettingsCardProps): JSX.Element {
  const [hasOpened, setHasOpened] = createSignal(
    untrack(() => props.open ?? props.defaultOpen ?? true),
  );

  createEffect(() => {
    if (props.open === true) {
      setHasOpened(true);
    }
  });

  const handleOpenChange = (next: boolean): void => {
    if (next && props.open === undefined) {
      setHasOpened(true);
    }
    props.onOpenChange?.(next);
  };

  return (
    <Collapsible
      class="min-w-0"
      forceMount={hasOpened()}
      open={props.open}
      defaultOpen={props.defaultOpen ?? true}
      onOpenChange={handleOpenChange}
    >
      <CardHeader class={props.headerClass}>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <CardTitle class="flex min-w-0 flex-1">
            <CollapsibleTrigger
              data-slot="settings-card-trigger"
              class={cn(
                "-mx-1 -my-1 flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-left",
                "transition-colors motion-reduce:transition-none hover:text-foreground/80",
              )}
            >
              <SettingsCardChevron />
              <span class="min-w-0 break-words">{props.title}</span>
            </CollapsibleTrigger>
          </CardTitle>
          <Show when={props.hasActions}>
            <div
              data-slot="settings-card-actions"
              class="flex shrink-0 flex-wrap items-center gap-2"
            >
              {props.builtInActions}
              {props.customActions}
            </div>
          </Show>
        </div>
        <Show when={props.hasDescription}>
          <CardDescription>{props.description}</CardDescription>
        </Show>
      </CardHeader>
      <SettingsCardBody
        defaultContentClass={props.defaultContentClass}
        contentClass={props.contentClass}
      >
        {props.children}
      </SettingsCardBody>
    </Collapsible>
  );
}

/**
 * Shared settings card wrapper that renders a standard {@link Card} by default and upgrades
 * cleanly to an accessible {@link Collapsible} disclosure card when `collapsible` is `true`.
 *
 * Header actions remain siblings of the heading trigger so interactive buttons are never nested
 * and clicking header controls does not toggle collapse state. Defers mounting closed content
 * until first open, then keeps it mounted with `forceMount` so unsaved form state inside collapsed
 * cards is preserved while hidden without leaving stale `tabindex="0"` on nested tab panels.
 */
export function SettingsCard(props: SettingsCardProps): JSX.Element {
  const resolvedTitle = children(() => {
    const custom = props.title;
    return custom !== undefined ? custom : props.defaultTitle;
  });

  const resolvedDescription = children(() => {
    const custom = props.description;
    return custom !== undefined ? custom : props.defaultDescription;
  });

  const resolvedBuiltIn = children(() => props.builtInActions);
  const resolvedCustom = children(() => props.headerActions);

  const hasActions = (): boolean =>
    hasResolvedContent(resolvedBuiltIn()) || hasResolvedContent(resolvedCustom());

  const hasDescription = (): boolean => hasResolvedContent(resolvedDescription());

  return (
    <Card class={cn(props.defaultClass, props.class)}>
      <Show
        when={props.collapsible}
        fallback={
          <>
            <CardHeader class={props.headerClass}>
              <Show
                when={hasActions()}
                fallback={<CardTitle>{resolvedTitle()}</CardTitle>}
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>{resolvedTitle()}</CardTitle>
                  <div
                    data-slot="settings-card-actions"
                    class="flex shrink-0 flex-wrap items-center gap-2"
                  >
                    {resolvedBuiltIn()}
                    {resolvedCustom()}
                  </div>
                </div>
              </Show>
              <Show when={hasDescription()}>
                <CardDescription>{resolvedDescription()}</CardDescription>
              </Show>
            </CardHeader>
            <CardContent class={cn(props.defaultContentClass, props.contentClass)}>
              {props.children}
            </CardContent>
          </>
        }
      >
        <CollapsibleSettingsCard
          open={props.open}
          defaultOpen={props.defaultOpen}
          onOpenChange={props.onOpenChange}
          headerClass={props.headerClass}
          defaultContentClass={props.defaultContentClass}
          contentClass={props.contentClass}
          title={resolvedTitle()}
          description={resolvedDescription()}
          hasDescription={hasDescription()}
          builtInActions={resolvedBuiltIn()}
          customActions={resolvedCustom()}
          hasActions={hasActions()}
        >
          {props.children}
        </CollapsibleSettingsCard>
      </Show>
      {props.liveRegion}
    </Card>
  );
}
