import { createSignal, type Accessor, type JSX } from "solid-js";
import type { AiRoute } from "../../chat/index.js";
import { usePelenUi } from "../i18n/index.js";
import { Button } from "../primitives/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../primitives/dialog.js";
import type {
  AiCapabilityController,
  AiLadderWriteOptions,
  AiLadderWriteResult,
} from "./create-capability-settings.js";
import { modelName } from "./merge-models.js";

/** A write that waits for the user to accept that stored vectors become unusable. */
export interface ReindexPrompt {
  open: Accessor<boolean>;
  /** Name of the new embedding model. */
  model: Accessor<string>;
  confirm(): void;
  cancel(): void;
  /**
   * Starts a write. `onResult` receives its result, unless the user has to confirm it first; then it
   * receives the result of the confirmed write, or nothing after a cancel. A block that shows another
   * capability by then receives nothing either.
   */
  run(
    write: (options: AiLadderWriteOptions) => Promise<AiLadderWriteResult>,
    first: AiRoute | undefined,
    onResult: (result: AiLadderWriteResult) => void,
  ): Promise<void>;
}

/** Creates the confirmation of one block. The block that starts a write also asks for it. */
export function createReindexPrompt(settings: Accessor<AiCapabilityController>): ReindexPrompt {
  const [open, setOpen] = createSignal(false);
  const [model, setModel] = createSignal("");
  let retry: (() => void) | undefined;
  return {
    open,
    model,
    confirm() {
      setOpen(false);
      retry?.();
      retry = undefined;
    },
    cancel() {
      setOpen(false);
      retry = undefined;
    },
    async run(write, first, onResult) {
      const target = settings();
      const report = (result: AiLadderWriteResult): void => {
        if (settings() === target) onResult(result);
      };
      const result = await write({});
      if (result !== "reindex_required") return report(result);
      if (settings() !== target) return;
      setModel(first ? modelName(target.catalog(), first) : "");
      retry = () => void write({ confirmReindex: true }).then(report);
      setOpen(true);
    },
  };
}

/** Confirmation dialog of a {@link ReindexPrompt}. */
export function ReindexDialog(props: {
  prompt: ReindexPrompt;
  /** Takes the focus after a confirmation, when the button that started the write is disabled. */
  focusAfter?: () => HTMLElement | undefined;
}): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().aiCapabilities;
  let confirmed = false;
  return (
    <Dialog open={props.prompt.open()} onOpenChange={(open) => { if (!open) props.prompt.cancel(); }}>
      <DialogContent
        onOpenAutoFocus={() => { confirmed = false; }}
        onCloseAutoFocus={(event) => {
          const target = confirmed ? props.focusAfter?.() : undefined;
          if (target === undefined) return;
          event.preventDefault();
          target.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{t().reindexTitle}</DialogTitle>
          <DialogDescription>{t().reindexDescription(props.prompt.model())}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.prompt.cancel()}>
            {ui.messages().aiSettings.cancel}
          </Button>
          <Button
            onClick={() => {
              confirmed = true;
              props.prompt.confirm();
            }}
          >
            {t().reindexConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
