import { IconSparkles } from "@pelen/kit/ui";

/** Empty conversation state shared by the chat page and the chat sidebar. */
export function ChatEmpty() {
  return (
    <div class="grid justify-items-center gap-3">
      <IconSparkles size={32} class="text-primary" />
      <p class="text-xl font-semibold">What would you like to work on?</p>
      <p class="text-sm text-muted-foreground">Ask a question or describe a task below.</p>
    </div>
  );
}
