import { A, useParams } from "@solidjs/router";
import { Badge, buttonVariants, PageHeader } from "@pelen/kit/ui";
import { Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { CodeBlock } from "../docs/code-block";
import { CopyMarkdownButton } from "../docs/copy-markdown-button";
import { PropsTable } from "../docs/props-table";
import { ThemeStrip } from "../docs/theme-strip";
import { CATEGORIES, findComponent, propsFor } from "../registry/content";
import { previews } from "../registry/previews/index";
import { NotFound } from "./not-found";

export function ComponentPage() {
  const params = useParams();
  const entry = () => findComponent(params.slug ?? "");
  return (
    <Show when={entry()} keyed fallback={<NotFound />}>
      {(component) => {
        const preview = previews[component.slug]!;
        const category = CATEGORIES.find((cat) => cat.id === component.category);
        return (
          <article class="grid min-w-0 gap-9">
            <div class="flex flex-wrap items-center gap-2.5">
              <A href="/components" class="text-sm text-muted-foreground transition-colors hover:text-foreground">
                ← All components
              </A>
              <Show when={category}>
                {(cat) => <Badge variant="secondary">{cat().label}</Badge>}
              </Show>
            </div>
            <PageHeader
              title={component.name}
              description={component.description}
              actions={
                <div class="flex flex-wrap items-center gap-2">
                  <A href="/api/ui" class={buttonVariants({ variant: "ghost", size: "sm" })}>
                    API reference →
                  </A>
                  <CopyMarkdownButton docPath={`docs/components/${component.slug}.md`} />
                </div>
              }
              class="flex-col items-start gap-4 sm:flex-col sm:items-start sm:justify-start [&_h1]:text-3xl [&>div:first-child]:max-w-[65ch] [&>div:last-child]:min-w-0 [&>div:last-child]:shrink"
            />
            <section class="grid min-w-0 gap-3">
              <h2 class="text-xl font-semibold">Preview</h2>
              <div class="relative flex min-h-56 min-w-0 items-center justify-center overflow-x-auto rounded-xl border border-border bg-background p-6">
                <Dynamic component={preview} />
              </div>
            </section>
            <section class="grid min-w-0 gap-3">
              <h2 class="text-xl font-semibold">Theme previews</h2>
              <ThemeStrip preview={preview} />
            </section>
            <section class="grid min-w-0 gap-3">
              <h2 class="text-xl font-semibold">Usage</h2>
              <CodeBlock code={component.usage} lang="tsx" />
            </section>
            <section class="grid min-w-0 gap-3">
              <h2 class="text-xl font-semibold">Props</h2>
              <PropsTable props={propsFor(component)} interfaceName={component.propsInterface} />
            </section>
          </article>
        );
      }}
    </Show>
  );
}
