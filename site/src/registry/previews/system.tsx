import {
  Badge,
  Button,
  CpuCard,
  DiskCard,
  GpuCard,
  HardwareCard,
  IconServer,
  RamCard,
  Sparkline,
  SystemStatusStrip,
} from "@pelen/kit/ui";
import { createSignal, onCleanup, type Component } from "solid-js";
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

function HardwareCardPreview() {
  return (
    <HardwareCard
      class="w-full max-w-sm"
      title="Inference node"
      subtitle="gpu-worker-01 · linux"
      icon={<IconServer size={15} />}
      badge="56°C"
      tone="normal"
    >
      <div class="grid gap-2">
        <div class="flex items-baseline justify-between text-xs text-muted-foreground">
          <span>Queue utilization</span>
          <span class="font-mono font-semibold text-foreground">48%</span>
        </div>
        <Sparkline values={[28, 34, 41, 39, 52, 46, 48, 54, 49, 48]} />
      </div>
    </HardwareCard>
  );
}

function CpuCardPreview() {
  return <CpuCard class="w-full max-w-sm" snapshot={demoSystemSnapshot} history={demoSystemHistory} />;
}

function GpuCardPreview() {
  return <GpuCard class="w-full max-w-sm" snapshot={demoSystemSnapshot} history={demoSystemHistory} />;
}

function RamCardPreview() {
  return <RamCard class="w-full max-w-sm" snapshot={demoSystemSnapshot} history={demoSystemHistory} />;
}

function DiskCardPreview() {
  return <DiskCard class="w-full max-w-sm" snapshot={demoSystemSnapshot} />;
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
        <CpuCard snapshot={latest()} history={history()} />
        <RamCard snapshot={latest()} history={history()} />
        <GpuCard snapshot={latest()} history={history()} />
        <DiskCard snapshot={latest()} />
      </div>
    </section>
  );
}

export const systemPreviews: Record<string, Component> = {
  "system-status-strip": SystemStatusStripPreview,
  "hardware-card": HardwareCardPreview,
  "cpu-card": CpuCardPreview,
  "gpu-card": GpuCardPreview,
  "ram-card": RamCardPreview,
  "disk-card": DiskCardPreview,
};
