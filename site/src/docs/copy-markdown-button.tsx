import { Button, buttonVariants, cn, IconCopy, toast } from "pelen/ui";
import { createSignal, type JSX } from "solid-js";
import { assetUrl } from "../lib/site";

export interface CopyMarkdownButtonProps {
  /** Path of the raw Markdown file under the site base, e.g. `docs/themes.md`. */
  docPath: string;
  class?: string;
}

/** "Copy Markdown" + "LLM view" actions for a docs page's raw `.md` source. */
export function CopyMarkdownButton(props: CopyMarkdownButtonProps): JSX.Element {
  const [busy, setBusy] = createSignal(false);
  const url = () => assetUrl(props.docPath);

  const copy = async () => {
    setBusy(true);
    try {
      const response = await fetch(url(), { headers: { Accept: "text/markdown, text/plain" } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const markdown = await response.text();
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(markdown);
      toast({ title: "Markdown copied", description: "Paste it into your LLM or notes.", variant: "success", duration: 2500 });
    } catch {
      toast({
        title: "Couldn't copy Markdown",
        description: "Open the LLM view and copy the text manually.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class={cn("flex shrink-0 items-center gap-2", props.class)}>
      <Button variant="outline" size="sm" loading={busy()} onClick={() => void copy()}>
        {busy() ? null : <IconCopy size={14} />}
        Copy Markdown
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
