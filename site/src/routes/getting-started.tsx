import markdown from "../../content/getting-started.md?raw";
import { DocPage } from "../docs/doc-page";
import { InstallTabs } from "../docs/install-tabs";

export function GettingStarted() {
  return <DocPage markdown={markdown} docPath="docs/getting-started.md" eyebrow="Start here">
    <section class="grid gap-4">
      <h2 class="text-xl font-semibold">Install with your package manager</h2>
      <InstallTabs />
      <h3 class="font-medium">SolidJS UI peer dependencies</h3>
      <InstallTabs packages="@pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority" />
      <InstallTabs packages="tailwindcss @tailwindcss/vite vite-plugin-solid" dev />
    </section>
  </DocPage>;
}
