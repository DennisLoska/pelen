import { PELEN_SKILLS } from "@pelen/kit/skills";
import {
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconDownload,
} from "@pelen/kit/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import markdown from "../../content/skills.md?raw";
import { DocPage } from "../docs/doc-page.js";
import { collectHeadingSlugs, DocProse, splitAfterH2Section } from "../docs/doc-prose.js";
import { assetUrl, createCopyFeedback } from "../lib/site.js";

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
  const [openSkills, setOpenSkills] = createSignal<ReadonlySet<string>>(new Set());

  const setSkillOpen = (name: string, open: boolean) => {
    setOpenSkills((prev) => {
      if (prev.has(name) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(name);
      else next.delete(name);
      return next;
    });
  };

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
      renderBody={(body) => {
        const sections = createMemo(() => splitAfterH2Section(body(), "Included skills"));
        const beforeSlugs = createMemo(() => collectHeadingSlugs(sections().before));
        return (
          <>
            <div class="flex min-w-0 flex-col gap-5">
              <DocProse markdown={sections().before} />
              <section class="grid gap-4 md:grid-cols-2" aria-label="Included skills">
                <For each={PELEN_SKILLS}>
                  {(skill) => {
                    const isOpen = () => openSkills().has(skill.name);
                    return (
                      <Card class={cn("flex min-w-0 flex-col", isOpen() ? "md:col-span-2" : "h-full")}>
                        <CardHeader>
                          <CardTitle class="font-mono text-base">{skill.name}</CardTitle>
                          <CardDescription>{skill.description}</CardDescription>
                        </CardHeader>
                        <CardContent class="mt-auto flex min-w-0 flex-col gap-3">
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
                          <details
                            class="skill-preview min-w-0 overflow-hidden rounded-lg border border-border bg-background/50"
                            onToggle={(event) => setSkillOpen(skill.name, event.currentTarget.open)}
                          >
                            <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium text-muted-foreground select-none hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                              <span>Preview SKILL.md</span>
                              <span class="inline-flex items-center gap-1.5 font-mono text-[11px] opacity-80">
                                <span>{isOpen() ? "Hide" : "Show"}</span>
                                <IconChevronDown
                                  size={14}
                                  class={cn("shrink-0", isOpen() && "rotate-180")}
                                />
                              </span>
                            </summary>
                            <div class="min-w-0 max-h-[34rem] overflow-y-auto border-t border-border px-4 py-4">
                              <DocProse class="skill-preview-prose" idPrefix={skill.name} markdown={skill.content} />
                            </div>
                          </details>
                        </CardContent>
                      </Card>
                    );
                  }}
                </For>
              </section>
            </div>
            <Show when={sections().after}>
              {(rest) => <DocProse markdown={rest()} usedIds={beforeSlugs()} />}
            </Show>
          </>
        );
      }}
    />
  );
}
