import { PELEN_SKILLS } from "@pelen/kit/skills";
import {
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  IconCheck,
  IconCopy,
  IconDownload,
} from "@pelen/kit/ui";
import { For, Show } from "solid-js";
import markdown from "../../content/skills.md?raw";
import { DocPage } from "../docs/doc-page";
import { DocProse } from "../docs/doc-prose";
import { assetUrl, createCopyFeedback } from "../lib/site";

function CopyCurlButton(props: { name: string }) {
  const feedback = createCopyFeedback(1500);
  const curlCommand = () =>
    `curl -O ${typeof window === "undefined" ? "https://pelen.dev" : window.location.origin}${assetUrl("skills/" + props.name + ".md")}`;

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => void feedback.copy(curlCommand(), `Copied curl command for ${props.name}`)}
    >
      <Show when={feedback.copied()} fallback={<IconCopy size={14} />}>
        <IconCheck size={14} class="text-success" />
      </Show>
      <span>{feedback.copied() ? "Copied curl" : "Copy curl"}</span>
    </Button>
  );
}

export function Skills() {
  return (
    <DocPage
      markdown={markdown}
      docPath="docs/skills.md"
      api="skills"
      eyebrow="Learn · @pelen/kit/skills"
      actions={
        <a href={assetUrl("skills/pelen-skills.md")} download="" class={buttonVariants({ variant: "outline", size: "sm" })}>
          Download all skills
        </a>
      }
    >
      <section class="grid gap-4 md:grid-cols-2">
        <For each={PELEN_SKILLS}>
          {(skill) => (
            <Card class="flex h-full flex-col">
              <CardHeader>
                <CardTitle class="font-mono text-base">{skill.name}</CardTitle>
                <CardDescription>{skill.description}</CardDescription>
              </CardHeader>
              <CardContent class="mt-auto grid gap-3">
                <div class="flex flex-wrap items-center gap-2">
                  <a
                    class={buttonVariants({ variant: "outline", size: "sm" })}
                    href={assetUrl("skills/" + skill.name + ".md")}
                    download=""
                  >
                    <IconDownload size={14} />
                    <span>{skill.name}.md</span>
                  </a>
                  <CopyCurlButton name={skill.name} />
                </div>
                <details class="rounded-lg border border-border bg-background/50 p-3">
                  <summary class="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
                    Preview SKILL.md
                  </summary>
                  <DocProse class="mt-4" idPrefix={skill.name} markdown={skill.content} />
                </details>
              </CardContent>
            </Card>
          )}
        </For>
      </section>
    </DocPage>
  );
}
