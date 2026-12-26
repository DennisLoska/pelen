import { A, useParams } from "@solidjs/router";
import { PageHeader } from "@pelen/kit/ui";
import { Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { CodeBlock } from "../docs/code-block";
import { CopyMarkdownButton } from "../docs/copy-markdown-button";
import { PropsTable } from "../docs/props-table";
import { ThemeStrip } from "../docs/theme-strip";
import { findComponent, propsFor } from "../registry/content";
import { previews } from "../registry/previews";
import { NotFound } from "./not-found";

export function ComponentPage() {
  const params = useParams();
  const entry = () => findComponent(params.slug ?? "");
  return <Show when={entry()} keyed fallback={<NotFound />}>{component => {
    const preview = previews[component.slug]!;
    return <article class="grid min-w-0 gap-9">
      <A href="/components" class="text-sm text-muted-foreground hover:text-foreground">← All components</A>
      <PageHeader title={component.name} description={component.description} actions={<CopyMarkdownButton docPath={`docs/components/${component.slug}.md`} />} class="[&_h1]:text-3xl" />
      <section class="grid min-w-0 gap-3">
        <h2 class="text-xl font-semibold">Preview</h2>
        <div class="relative flex min-h-56 min-w-0 items-center justify-center overflow-x-auto rounded-xl border border-border bg-background p-6"><Dynamic component={preview} /></div>
      </section>
      <section class="grid min-w-0 gap-3"><h2 class="text-xl font-semibold">Theme previews</h2><ThemeStrip preview={preview} /></section>
      <section class="grid min-w-0 gap-3"><h2 class="text-xl font-semibold">Usage</h2><CodeBlock code={component.usage} lang="tsx" /></section>
      <section class="grid min-w-0 gap-3"><h2 class="text-xl font-semibold">Props</h2><PropsTable props={propsFor(component)} interfaceName={component.propsInterface} /></section>
    </article>;
  }}</Show>;
}
