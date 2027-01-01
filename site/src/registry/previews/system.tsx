import {
  Badge,
  Button,
  SystemMetricCard,
  SystemStatusStrip,
} from "@pelen/kit/ui";
import { createSignal, For, onCleanup, type Component } from "solid-js";
import { demoSystemHistory, demoSystemSnapshot, makeDemoSystemSnapshot } from "../demo-data.js";

function SystemStatusStripPreview() {
  const [variant, setVariant] = createSignal<"bar" | "compact">("bar");
  return (
    <div class="grid w-full gap-3">
      <div class="flex gap-2">
        <Button size="sm" variant={variant() === "bar" ? "default" : "outline"} onClick={() => setVariant("bar")}>Bar</Button>
        <Button size="sm" variant={variant() === "compact" ? "default" : "outline"} onClick={() => setVariant("compact")}>Compact</Button>
      </div>
      <SystemStatusStrip snapshot={demoSystemSnapshot} variant={variant()} />
    </div>
  );
}

const METRICS = ["cpu", "ram", "gpu", "disk"] as const;

function SystemMetricCardPreview() {
  const [metric, setMetric] = createSignal<(typeof METRICS)[number]>("cpu");
  return (
    <div class="grid w-full max-w-sm gap-3">
      <div class="flex flex-wrap gap-2">
        <For each={METRICS}>
          {(id) => (
            <Button size="sm" variant={metric() === id ? "default" : "outline"} onClick={() => setMetric(id)}>
              {id.toUpperCase()}
            </Button>
          )}
        </For>
      </div>
      <SystemMetricCard metric={metric()} snapshot={demoSystemSnapshot} history={demoSystemHistory} />
    </div>
  );
}

/** Interactive live-mock telemetry dashboard for `/system` (zero network calls). */
export function DemoSystemTelemetry() {
  const [tick, setTick] = createSignal(demoSystemHistory.length);
  const [history, setHistory] = createSignal(demoSystemHistory);
  const [paused, setPaused] = createSignal(false);

  const step = () => {
    const nextTick = tick() + 1;
    setTick(nextTick);
    const nextSnap = makeDemoSystemSnapshot(nextTick);
    setHistory((prev) => [...prev.slice(-19), nextSnap]);
  };

  const timer = setInterval(() => {
    if (!paused()) step();
  }, 2000);
  onCleanup(() => clearInterval(timer));

  const latest = () => history()[history().length - 1] ?? demoSystemSnapshot;

  return (
    <section class="grid gap-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Badge variant={paused() ? "secondary" : "success"}>{paused() ? "Paused" : "Live mock · 2s"}</Badge>
          <span class="text-xs text-muted-foreground">Simulated locally with zero backend or network calls.</span>
        </div>
        <div class="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setPaused((v) => !v)}>
            {paused() ? "Resume" : "Pause"}
          </Button>
          <Button size="sm" variant="outline" onClick={step}>
            Sample now
          </Button>
        </div>
      </div>
      <SystemStatusStrip snapshot={latest()} variant="bar" />
      <div class="grid gap-4 md:grid-cols-2">
        <For each={METRICS}>{(metric) => <SystemMetricCard metric={metric} snapshot={latest()} history={history()} />}</For>
      </div>
    </section>
  );
}

export const systemPreviews: Record<string, Component> = {
  "system-status-strip": SystemStatusStripPreview,
  "system-metric-card": SystemMetricCardPreview,
};
