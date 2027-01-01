import { cn, IconButton, IconCheck, IconCopy, Tabs, TabsContent, TabsList, TabsTrigger } from "@pelen/kit/ui";
import { createSignal, For, Show, type JSX } from "solid-js";
import { createCopyFeedback } from "../lib/site.js";

export const PACKAGE_MANAGERS = ["npm", "bun", "pnpm", "yarn"] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

const STORAGE_KEY = "pelen-docs-pm";
const [packageManager, setPackageManagerSignal] = createSignal<PackageManager>(readStoredManager());

function readStoredManager(): PackageManager {
  try {
    const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    return (PACKAGE_MANAGERS as readonly string[]).includes(stored ?? "") ? (stored as PackageManager) : "npm";
  } catch {
    return "npm";
  }
}

function setPackageManager(value: string): void {
  if (!(PACKAGE_MANAGERS as readonly string[]).includes(value)) return;
  setPackageManagerSignal(value as PackageManager);
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Storage blocked: the choice simply is not remembered.
  }
}

/** Install command for a package manager (`dev` adds the dev-dependency flag). */
export function installCommand(pm: PackageManager, packages: string, dev = false): string {
  switch (pm) {
    case "npm":
      return `npm install ${dev ? "-D " : ""}${packages}`;
    case "bun":
      return `bun add ${dev ? "-d " : ""}${packages}`;
    case "pnpm":
      return `pnpm add ${dev ? "-D " : ""}${packages}`;
    case "yarn":
      return `yarn add ${dev ? "-D " : ""}${packages}`;
  }
}

export interface InstallTabsProps {
  /** Space-separated packages to install. @default "@pelen/kit" */
  packages?: string;
  /** Install as dev dependencies. */
  dev?: boolean;
  class?: string;
}

/**
 * npm / bun / pnpm / yarn install command switcher with copy. The selected package
 * manager is shared by every instance and remembered across visits.
 */
export function InstallTabs(props: InstallTabsProps): JSX.Element {
  const { copied, copy } = createCopyFeedback();
  const command = (pm: PackageManager) => installCommand(pm, props.packages ?? "@pelen/kit", props.dev);
  return (
    <Tabs
      value={packageManager()}
      onChange={setPackageManager}
      class={cn("overflow-hidden rounded-xl border border-border bg-surface", props.class)}
    >
      <div class="flex items-center justify-between gap-2 border-b border-border bg-muted/40 pr-1.5">
        <TabsList class="h-10 self-center gap-0 rounded-none border-0 bg-transparent p-0 px-1">
          <For each={PACKAGE_MANAGERS}>
            {(pm) => (
              <TabsTrigger value={pm} touchTarget="compact" class="h-8 px-3 font-mono text-xs">
                {pm}
              </TabsTrigger>
            )}
          </For>
        </TabsList>
        <IconButton
          label={copied() ? "Copied" : "Copy install command"}
          variant="ghost"
          touchTarget="compact"
          class="size-7"
          onClick={() => void copy(command(packageManager()), "Install command copied")}
        >
          <Show when={copied()} fallback={<IconCopy size={14} />}>
            <IconCheck size={14} />
          </Show>
        </IconButton>
      </div>
      <For each={PACKAGE_MANAGERS}>
        {(pm) => (
          <TabsContent value={pm} class="mt-0 overflow-x-auto px-4 py-3.5 font-mono text-[13px] text-foreground">
            <span class="select-none text-muted-foreground">$ </span>
            {command(pm)}
          </TabsContent>
        )}
      </For>
    </Tabs>
  );
}
