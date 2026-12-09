import { Button, buttonVariants, cn, IconCheck, IconCopy, toast } from "@pelen/kit/ui";
import { createSignal, onCleanup, Show, type JSX } from "solid-js";
import { assetUrl, createCopyFeedback } from "../lib/site.js";

export interface CopyMarkdownButtonProps {
  /** Path of the raw Markdown file under the site base, e.g. `docs/themes.md`. */
  docPath: string;
  class?: string;
}

/** "Copy Markdown" + "LLM view" actions for a docs page's raw `.md` source. */
export function CopyMarkdownButton(props: CopyMarkdownButtonProps): JSX.Element {
  const [busy, setBusy] = createSignal(false);
  const feedback = createCopyFeedback();
  const url = () => assetUrl(props.docPath);
  let disposed = false;
  let activeController: AbortController | undefined;

  onCleanup(() => {
    disposed = true;
    activeController?.abort();
    activeController = undefined;
  });

  const copy = async () => {
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    setBusy(true);
    try {
      const response = await fetch(url(), {
        headers: { Accept: "text/markdown, text/plain" },
        signal: controller.signal,
      });
      if (disposed) return;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const markdown = await response.text();
      if (disposed) return;
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(markdown);
      if (disposed || controller.signal.aborted) return;
      toast({ title: "Markdown copied", description: "Paste it into your LLM or notes.", variant: "success", duration: 2500 });
      feedback.trigger();
    } catch {
      if (disposed || controller.signal.aborted) return;
      toast({
        title: "Couldn't copy Markdown",
        description: "Open the LLM view and copy the text manually.",
        variant: "destructive",
      });
    } finally {
      if (activeController === controller) {
        activeController = undefined;
        if (!disposed) setBusy(false);
      }
    }
  };

  return (
    <div class={cn("flex shrink-0 items-center gap-2", props.class)}>
      <Button variant="outline" size="sm" loading={busy()} onClick={() => void copy()}>
        <Show when={!busy()}>
          <Show when={feedback.copied()} fallback={<IconCopy size={14} />}>
            <IconCheck size={14} />
          </Show>
        </Show>
        {feedback.copied() ? "Copied" : "Copy Markdown"}
      </Button>
      <a
        href={url()}
        target="_blank"
        rel="external noopener"
        class={buttonVariants({ variant: "ghost", size: "sm" })}
        title="Open the raw Markdown source"
      >
        LLM view
      </a>
    </div>
  );
}
