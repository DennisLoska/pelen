import { A } from "@solidjs/router";
import { Card, CardDescription, CardHeader, CardTitle, Badge } from "@pelen/kit/ui";
import { For } from "solid-js";
import markdown from "../../content/components.md?raw";
import { DocPage } from "../docs/doc-page";
import { components, CATEGORIES } from "../registry/content";

export function ComponentsIndex() {
  return <DocPage markdown={markdown} docPath="docs/components.md" api="ui" eyebrow="Entry Point · @pelen/kit/ui">
    <div class="grid gap-8">
      <For each={CATEGORIES}>{category => <section class="grid gap-3">
        <h2 class="text-xl font-semibold">{category.label}</h2>
        <p class="text-sm text-muted-foreground">{category.description}</p>
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <For each={components.filter(entry => entry.category === category.id)}>{entry => <A href={"/components/" + entry.slug} class="group block rounded-xl focus-visible:ring-2 focus-visible:ring-ring">
            <Card class="h-full transition-colors group-hover:border-primary"><CardHeader>
              <CardTitle class="flex items-center justify-between gap-2 text-base">{entry.name}<Badge variant="outline">→</Badge></CardTitle>
              <CardDescription>{entry.description}</CardDescription>
            </CardHeader></Card>
          </A>}</For>
        </div>
      </section>}</For>
    </div>
  </DocPage>;
}
