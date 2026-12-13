import { PELEN_SKILLS } from "@pelen/kit/skills";
import { buttonVariants, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@pelen/kit/ui";
import { For } from "solid-js";
import markdown from "../../content/skills.md?raw";
import { DocPage } from "../docs/doc-page";
import { DocProse } from "../docs/doc-prose";
import { CodeBlock } from "../docs/code-block";
import { assetUrl } from "../lib/site";

export function Skills() {
  return <DocPage markdown={markdown} docPath="docs/skills.md" api="skills" eyebrow="Entry Point · @pelen/kit/skills"
    actions={<a href={assetUrl("skills/pelen-skills.md")} download="" class={buttonVariants({ variant: "outline", size: "sm" })}>Download all skills</a>}>
    <section class="grid gap-5">
      <CodeBlock lang="bash" code="cp -r node_modules/@pelen/kit/skills/* .agents/skills/" />
      <For each={PELEN_SKILLS}>{skill => <Card>
        <CardHeader><CardTitle class="font-mono">{skill.name}</CardTitle><CardDescription>{skill.description}</CardDescription></CardHeader>
        <CardContent class="grid gap-4">
          <CodeBlock lang="bash" code={`curl -O ${window.location.origin}${assetUrl("skills/" + skill.name + ".md")}`} />
          <a class={buttonVariants({ variant: "outline", size: "sm", class: "w-fit" })} href={assetUrl("skills/" + skill.name + ".md")} download="">Download {skill.name}.md</a>
          <details class="rounded-lg border border-border p-4"><summary class="cursor-pointer font-medium">Preview SKILL.md</summary><DocProse class="mt-4" idPrefix={skill.name} markdown={skill.content} /></details>
        </CardContent>
      </Card>}</For>
    </section>
  </DocPage>;
}
