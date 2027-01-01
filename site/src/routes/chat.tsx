import markdown from "../../content/chat.md?raw";
import { DocPage } from "../docs/doc-page";
import { DemoChatPanel } from "../registry/previews/index";

export function Chat() {
  return (
    <DocPage markdown={markdown} docPath="docs/chat.md" api={["chat", "chat-server"]} eyebrow="Reference · @pelen/kit/chat">
      <figure class="grid gap-2">
        <DemoChatPanel showUsage />
        <figcaption class="text-xs text-muted-foreground">
          Live offline preview powered by <code>scriptedTransport</code> with zero API keys.
        </figcaption>
      </figure>
    </DocPage>
  );
}
