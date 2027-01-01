import { Tabs as KobalteTabs, useTabsContext } from "@kobalte/core/tabs";
import {
  createContext,
  createRenderEffect,
  createSignal,
  createUniqueId,
  onCleanup,
  splitProps,
  useContext,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { touchTargetClass } from "./touch-target.js";

interface IdRegistry {
  get: (value: string) => string | undefined;
  register: (value: string, id: string, kobalteMap?: () => Map<string, string>) => void;
}

interface TabsIds {
  prefix: () => string;
  contents: IdRegistry;
  triggers: IdRegistry;
}

const TabsIdsContext = createContext<TabsIds>();

function createIdRegistry(): IdRegistry {
  const [ids, setIds] = createSignal<ReadonlyMap<string, string>>(new Map());
  return {
    get: (value) => ids().get(value),
    register: (value, id, kobalteMap) => {
      setIds((previous) => new Map(previous).set(value, id));
      onCleanup(() => {
        const map = kobalteMap?.();
        if (map?.get(value) === id) map.delete(value);
        setIds((previous) => {
          if (previous.get(value) !== id) return previous;
          const next = new Map(previous);
          next.delete(value);
          return next;
        });
      });
    },
  };
}

function useTabsIds(): TabsIds {
  const ids = useContext(TabsIdsContext);
  if (!ids) throw new Error("Tabs parts must be rendered inside <Tabs>.");
  return ids;
}

/** Props for {@link Tabs}. */
export interface TabsProps extends Omit<JSX.HTMLAttributes<HTMLDivElement>, "onChange"> {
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
  /** Test identifier forwarded to the tabs root container. */
  "data-testid"?: string;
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
  const generatedPrefix = `tabs-${createUniqueId()}`;
  const ids: TabsIds = {
    prefix: () => props.id ?? generatedPrefix,
    contents: createIdRegistry(),
    triggers: createIdRegistry(),
  };
  return (
    <TabsIdsContext.Provider value={ids}>
      <KobalteTabs class={cn("flex min-w-0 max-w-full flex-col gap-2", local.class)} {...rest} />
    </TabsIdsContext.Provider>
  );
}

/** Props for {@link TabsList}. */
export interface TabsListProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the tab list container. */
  class?: string;
  /** Test identifier forwarded to the tab list container. */
  "data-testid"?: string;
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
        "relative inline-flex h-auto w-fit max-w-full self-start items-center justify-start overflow-x-auto rounded-lg bg-muted p-1 text-muted-foreground [scrollbar-width:none]",
        local.class,
      )}
      {...rest}
    />
  );
}

/** Props for {@link TabsTrigger}. */
export interface TabsTriggerProps
  extends Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  /** Unique identifier matching a sibling {@link TabsContent}. */
  value: string;
  /** Native button type; tabs always render as non-submitting buttons. @default "button" */
  type?: "button";
  /** Prevents selecting this tab when `true`. @default false */
  disabled?: boolean;
  /** Mobile hit area: `"auto"` is at least 44px tall below `md`, `"compact"` keeps the desktop height. @default "auto" */
  touchTarget?: "auto" | "compact";
  /** Additional classes merged onto the tab trigger button. */
  class?: string;
  /** Test identifier forwarded to the tab trigger button. */
  "data-testid"?: string;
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
  const context = useTabsContext();
  const ids = useTabsIds();
  const [local, rest] = splitProps(props, ["class", "id", "touchTarget"]);
  const triggerId = () => local.id ?? `${ids.prefix()}-trigger-${encodeURIComponent(props.value)}`;
  createRenderEffect(() => {
    ids.triggers.register(props.value, triggerId(), context.triggerIdsMap);
  });
  return (
    <KobalteTabs.Trigger
      id={triggerId()}
      aria-controls={ids.contents.get(props.value)}
      class={cn(
        "inline-flex min-h-7 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-[color,background-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-sm sm:px-3 sm:text-sm",
        touchTargetClass(local.touchTarget),
        local.class,
      )}
      {...rest}
    />
  );
}

/** Props for {@link TabsContent}. */
export interface TabsContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Unique identifier matching its controlling {@link TabsTrigger}. */
  value: string;
  /** Keeps the panel mounted in the DOM when inactive. @default false */
  forceMount?: boolean;
  /** Additional classes merged onto the tab panel container. */
  class?: string;
  /** Test identifier forwarded to the tab panel container. */
  "data-testid"?: string;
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
  const ids = useTabsIds();
  const [local, rest] = splitProps(props, ["class", "id"]);
  const isSelected = () => context.listState().selectedKey() === props.value;
  const contentId = () => local.id ?? `${ids.prefix()}-content-${encodeURIComponent(props.value)}`;
  createRenderEffect(() => {
    const value = props.value;
    const id = contentId();
    if (isSelected() || props.forceMount) {
      ids.contents.register(value, id, context.contentIdsMap);
    } else {
      onCleanup(() => {
        const map = context.contentIdsMap();
        if (map.get(value) === id) map.delete(value);
      });
    }
  });
  return (
    <KobalteTabs.Content
      hidden={!isSelected()}
      id={contentId()}
      aria-labelledby={ids.triggers.get(props.value)}
      class={cn(
        "mt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [&[hidden]]:hidden",
        local.class,
      )}
      {...rest}
    />
  );
}
