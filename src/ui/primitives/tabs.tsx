import { Tabs as KobalteTabs, useTabsContext } from "@kobalte/core/tabs";
import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link Tabs}. */
export interface TabsProps {
  /** Controlled value of the currently selected tab. */
  value?: string;
  /** Initial selected tab value in uncontrolled mode. */
  defaultValue?: string;
  /** Called with the newly selected tab's `value`. */
  onChange?: (value: string) => void;
  /** Layout orientation for keyboard arrow navigation. @default "horizontal" */
  orientation?: "horizontal" | "vertical";
  /** Whether tabs activate immediately on focus or only on click/Enter. @default "automatic" */
  activationMode?: "automatic" | "manual";
  /** Disables all tabs when `true`. @default false */
  disabled?: boolean;
  /** Additional classes merged onto the tabs root container. */
  class?: string;
  /** Tab list and panel children. */
  children?: JSX.Element;
}

/**
 * Accessible tabbed interface backed by `@kobalte/core/tabs`.
 *
 * @example
 * ```tsx
 * import { Tabs, TabsContent, TabsList, TabsTrigger } from "@pelen/kit/ui";
 *
 * const pkg = "@pelen/kit";
 *
 * export function InstallTabs() {
 *   return (
 *     <Tabs defaultValue="npm">
 *       <TabsList>
 *         <TabsTrigger value="npm">npm</TabsTrigger>
 *         <TabsTrigger value="bun">bun</TabsTrigger>
 *       </TabsList>
 *       <TabsContent value="npm">npm install {pkg}</TabsContent>
 *       <TabsContent value="bun">bun add {pkg}</TabsContent>
 *     </Tabs>
 *   );
 * }
 * ```
 */
export function Tabs(props: TabsProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteTabs class={cn("flex flex-col gap-2", local.class)} {...rest} />;
}

/** Props for {@link TabsList}. */
export interface TabsListProps {
  /** Additional classes merged onto the tab list container. */
  class?: string;
  /** {@link TabsTrigger} children. */
  children?: JSX.Element;
}

/**
 * Container grouping {@link TabsTrigger} buttons.
 *
 * @example
 * ```tsx
 * import { Tabs, TabsContent, TabsList, TabsTrigger } from "@pelen/kit/ui";
 *
 * const pkg = "@pelen/kit";
 *
 * export function InstallTabs() {
 *   return (
 *     <Tabs defaultValue="npm">
 *       <TabsList>
 *         <TabsTrigger value="npm">npm</TabsTrigger>
 *         <TabsTrigger value="bun">bun</TabsTrigger>
 *       </TabsList>
 *       <TabsContent value="npm">npm install {pkg}</TabsContent>
 *       <TabsContent value="bun">bun add {pkg}</TabsContent>
 *     </Tabs>
 *   );
 * }
 * ```
 */
export function TabsList(props: TabsListProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteTabs.List
      class={cn(
        "inline-flex h-9 max-w-full items-center justify-start overflow-x-auto rounded-lg bg-muted p-1 text-muted-foreground [scrollbar-width:none]",
        local.class,
      )}
      {...rest}
    />
  );
}

/** Props for {@link TabsTrigger}. */
export interface TabsTriggerProps {
  /** Unique identifier matching a sibling {@link TabsContent}. */
  value: string;
  /** Prevents selecting this tab when `true`. @default false */
  disabled?: boolean;
  /** Additional classes merged onto the tab trigger button. */
  class?: string;
  /** Visible tab label content. */
  children?: JSX.Element;
}

/**
 * Interactive button that activates its matching {@link TabsContent}.
 *
 * @example
 * ```tsx
 * import { Tabs, TabsContent, TabsList, TabsTrigger } from "@pelen/kit/ui";
 *
 * const pkg = "@pelen/kit";
 *
 * export function InstallTabs() {
 *   return (
 *     <Tabs defaultValue="npm">
 *       <TabsList>
 *         <TabsTrigger value="npm">npm</TabsTrigger>
 *         <TabsTrigger value="bun">bun</TabsTrigger>
 *       </TabsList>
 *       <TabsContent value="npm">npm install {pkg}</TabsContent>
 *       <TabsContent value="bun">bun add {pkg}</TabsContent>
 *     </Tabs>
 *   );
 * }
 * ```
 */
export function TabsTrigger(props: TabsTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteTabs.Trigger
      class={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-sm sm:px-3 sm:text-sm",
        local.class,
      )}
      {...rest}
    />
  );
}

/** Props for {@link TabsContent}. */
export interface TabsContentProps {
  /** Unique identifier matching its controlling {@link TabsTrigger}. */
  value: string;
  /** Keeps the panel mounted in the DOM when inactive. @default false */
  forceMount?: boolean;
  /** Additional classes merged onto the tab panel container. */
  class?: string;
  /** Tab panel body content. */
  children?: JSX.Element;
}

/**
 * Panel content associated with a {@link TabsTrigger}.
 *
 * @example
 * ```tsx
 * import { Tabs, TabsContent, TabsList, TabsTrigger } from "@pelen/kit/ui";
 *
 * const pkg = "@pelen/kit";
 *
 * export function InstallTabs() {
 *   return (
 *     <Tabs defaultValue="npm">
 *       <TabsList>
 *         <TabsTrigger value="npm">npm</TabsTrigger>
 *         <TabsTrigger value="bun">bun</TabsTrigger>
 *       </TabsList>
 *       <TabsContent value="npm">npm install {pkg}</TabsContent>
 *       <TabsContent value="bun">bun add {pkg}</TabsContent>
 *     </Tabs>
 *   );
 * }
 * ```
 */
export function TabsContent(props: TabsContentProps): JSX.Element {
  const context = useTabsContext();
  const [local, rest] = splitProps(props, ["class"]);
  const isSelected = () => context.listState().selectedKey() === props.value;
  return (
    <KobalteTabs.Content
      hidden={!isSelected()}
      class={cn(
        "mt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [&[hidden]]:hidden",
        local.class,
      )}
      {...rest}
    />
  );
}
