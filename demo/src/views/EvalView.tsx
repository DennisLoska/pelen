import { createMemo, createSignal, Show } from "solid-js";
import { sseTransport } from "@pelen/kit/chat";
import { createEvalClient } from "@pelen/kit/eval";
import { trpcEvalClient } from "@pelen/kit/rpc";
import { Button, EvalLab, IconRefresh, Select, toast } from "@pelen/kit/ui";
import { attempt, trpc } from "../lib/trpc.ts";

export function EvalView() {
  const [transport, setTransport] = createSignal("rest");
  const [revision, setRevision] = createSignal(0);
  const [busy, setBusy] = createSignal(false);
  const evalClient = createMemo(() => transport() === "rest" ? createEvalClient({ apiBase: "/api" }) : trpcEvalClient(trpc.eval));
  const copilot = sseTransport({ url: "/api/eval/copilot" });

  async function sync() {
    setBusy(true);
    const result = await attempt(() => trpc.workspace.ingestTodosToEval.mutate());
    setBusy(false);
    if (!result) return;
    toast({ title: "Dataset synced", description: result.inserted + " added · " + result.updated + " updated · " + result.skipped + " skipped", variant: "success" });
    setRevision(value => value + 1);
  }

  return (
    <div class="workspace">
      <header class="page-heading">
        <h1>Evaluations</h1>
        <div class="controls">
          <Select ariaLabel="Evaluation transport" value={transport()} onChange={setTransport}
            options={[{ value: "rest", label: "Fetch REST" }, { value: "trpc", label: "Typed tRPC" }]} />
          <Button class="h-auto min-h-9 whitespace-normal" loading={busy()} onClick={sync}><IconRefresh />Sync SQLite Todos → Eval Dataset</Button>
        </div>
      </header>
      <Show when={transport() + revision()} keyed>
        <EvalLab client={evalClient()} initialTab="overview" copilotTransport={copilot} title="Pelenloth Evaluation Lab" headingLevel={2} />
      </Show>
    </div>
  );
}
