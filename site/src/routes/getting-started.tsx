import markdown from "../../content/getting-started.md?raw";
import { DocPage } from "../docs/doc-page";
import { InstallTabs } from "../docs/install-tabs";
import { StarterShowcase } from "../docs/starter-showcase";

export function GettingStarted() {
  return (
    <DocPage markdown={markdown} docPath="docs/getting-started.md" eyebrow="Learn · Start here">
      <section class="grid gap-6">
        <StarterShowcase />
        <div class="grid gap-3 rounded-xl border border-border bg-card/50 p-4 sm:p-5">
          <p class="text-sm font-semibold text-foreground">Installing into an existing project?</p>
          <InstallTabs />
          <details class="text-sm text-muted-foreground">
            <summary class="cursor-pointer font-medium text-foreground">
              Optional SolidJS + Tailwind v4 UI peer dependencies
            </summary>
            <div class="mt-3 grid gap-2.5">
              <InstallTabs packages="@pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority" />
              <InstallTabs packages="tailwindcss @tailwindcss/vite vite-plugin-solid" dev />
            </div>
          </details>
        </div>
      </section>
    </DocPage>
  );
}
