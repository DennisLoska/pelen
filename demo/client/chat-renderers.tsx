import type { CustomPart } from "@pelen/kit/chat";
import { Button, type ChatRendererMap } from "@pelen/kit/ui";
import { createSignal } from "solid-js";
import { DEMO_START_PROMPT } from "../chat-card-prompts.js";

export const demoChatRenderers: ChatRendererMap<CustomPart> = {
  "demo.proposal": (part, ctx) => {
    const [sending, setSending] = createSignal(false);
    const [status, setStatus] = createSignal("");
    const label = () => {
      const { data } = part;
      return data && typeof data === "object" && "label" in data && typeof data.label === "string"
        ? data.label
        : "Run the example job";
    };

    const start = async () => {
      setSending(true);
      setStatus("Starting example job…");
      try {
        const sent = await ctx.send(DEMO_START_PROMPT);
        setStatus(sent ? "Example job request sent." : "Wait for the current response, then try again.");
      } catch {
        setStatus("Could not send the job request. Try again.");
      } finally {
        setSending(false);
      }
    };

    return (
      <div class="space-y-2 rounded-md border border-border bg-card px-3 py-2">
        <p class="font-medium">{label()}</p>
        <Button size="sm" disabled={sending()} onClick={() => void start()}>Start job</Button>
        <p role="status" class="text-sm text-muted-foreground">{status()}</p>
      </div>
    );
  },
  "demo.job": (part) => {
    const percent = () => {
      const { data } = part;
      return data && typeof data === "object" && "pct" in data && typeof data.pct === "number"
        ? data.pct
        : 0;
    };

    return (
      <div class="space-y-1 rounded-md border border-border bg-card px-3 py-2">
        <p class="font-medium">Example job</p>
        <progress aria-label="Example job progress" class="w-full" max={100} value={percent()} />
        <p role="status" class="text-sm text-muted-foreground">
          {percent() === 100 ? "Complete" : `${percent()}%`}
        </p>
      </div>
    );
  },
};
