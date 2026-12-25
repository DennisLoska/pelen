import { Collapsible as KobalteCollapsible, useCollapsibleContext } from "@kobalte/core/collapsible";
import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Collapsible}. */
export interface CollapsibleProps {
  /** Controlled open state of the collapsible section. */
  open?: boolean;
  /** Initial open state in uncontrolled mode. @default false */
  defaultOpen?: boolean;
  /** Called when the collapsible expands or collapses. */
  onOpenChange?: (open: boolean) => void;
  /** Prevents toggling the collapsible when `true`. @default false */
  disabled?: boolean;
  /** Keeps {@link CollapsibleContent} mounted in the DOM when closed. @default false */
  forceMount?: boolean;
  /** Additional classes merged onto the collapsible root container. */
  class?: string;
  /** Trigger and content children. */
  children?: JSX.Element;
}

/**
 * Accessible expandable and collapsible disclosure primitive backed by `@kobalte/core/collapsible`.
 *
 * @example
 * ```tsx
 * import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@pelen/kit/ui";
 *
 * export function ReleaseNotes() {
 *   return (
 *     <Collapsible defaultOpen>
 *       <CollapsibleTrigger>Release notes</CollapsibleTrigger>
 *       <CollapsibleContent>Added the accessible Collapsible primitive.</CollapsibleContent>
 *     </Collapsible>
 *   );
 * }
 * ```
 */
export function Collapsible(props: CollapsibleProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteCollapsible class={cn(local.class)} {...rest} />;
}

/** Props for {@link CollapsibleTrigger}. */
export interface CollapsibleTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Additional classes merged onto the trigger button. */
  class?: string;
  /** Trigger label or element content. */
  children?: JSX.Element;
}

/**
 * Interactive button that expands and collapses its parent {@link Collapsible}.
 *
 * @example
 * ```tsx
 * import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@pelen/kit/ui";
 *
 * export function ReleaseNotes() {
 *   return (
 *     <Collapsible>
 *       <CollapsibleTrigger>Release notes</CollapsibleTrigger>
 *       <CollapsibleContent>Added the accessible Collapsible primitive.</CollapsibleContent>
 *     </Collapsible>
 *   );
 * }
 * ```
 */
export function CollapsibleTrigger(props: CollapsibleTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteCollapsible.Trigger<"button">
      as="button"
      class={cn("focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link CollapsibleContent}. */
export interface CollapsibleContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the collapsible content container. */
  class?: string;
  /** Content revealed while the parent {@link Collapsible} is expanded. */
  children?: JSX.Element;
}

/**
 * Expandable region controlled by a sibling {@link CollapsibleTrigger}.
 *
 * @example
 * ```tsx
 * import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@pelen/kit/ui";
 *
 * export function ReleaseNotes() {
 *   return (
 *     <Collapsible defaultOpen>
 *       <CollapsibleTrigger>Release notes</CollapsibleTrigger>
 *       <CollapsibleContent>Added the accessible Collapsible primitive.</CollapsibleContent>
 *     </Collapsible>
 *   );
 * }
 * ```
 */
export function CollapsibleContent(props: CollapsibleContentProps): JSX.Element {
  const context = useCollapsibleContext();
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteCollapsible.Content
      hidden={!context.isOpen()}
      class={cn("overflow-hidden [&[hidden]]:hidden", local.class)}
      {...rest}
    />
  );
}
