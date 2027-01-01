import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  BarChart,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  CodeBlock,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ColorInput,
  Combobox,
  CompareBar,
  DEFAULT_LANGUAGES,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DiffView,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  FileDropzone,
  FileInput,
  IconButton,
  IconChevronRight,
  IconCopy,
  IconMessage,
  Input,
  Kbd,
  Label,
  LanguagePicker,
  MetricCard,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ProgressBar,
  RadioGroup,
  RadioGroupItem,
  RadioInput,
  RangeInput,
  ScrollArea,
  ScrollBar,
  Select,
  SequenceCard,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Skeleton,
  Slider,
  Spinner,
  Switch,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  buttonVariants,
  type DataTableColumn,
} from "@pelen/kit/ui";
import { createSignal, createUniqueId, type Component } from "solid-js";
import { PreviewPortalTheme } from "../../docs/theme-strip.js";
import { demoSequenceSnapshot } from "../demo-data.js";
import { copyText } from "../../lib/site.js";
import { usePreviewToast } from "./shared.js";

function Actions() {
  return (
    <div class="flex flex-wrap gap-2">
      <Button>Save changes</Button>
      <Button variant="outline">Cancel</Button>
      <Button variant="destructive">Delete</Button>
      <Button loading>Saving…</Button>
    </div>
  );
}

function Statuses() {
  return (
    <div class="flex flex-wrap gap-2">
      <Badge>Default</Badge>
      <Badge variant="success">Ready</Badge>
      <Badge variant="warning">Cooldown</Badge>
      <Badge variant="outline">Draft</Badge>
    </div>
  );
}

function UsageCard() {
  return (
    <Card class="max-w-sm">
      <CardHeader>
        <CardTitle>Monthly usage</CardTitle>
        <CardDescription>Tokens routed across all providers.</CardDescription>
      </CardHeader>
      <CardContent>1.2M tokens</CardContent>
      <CardFooter>
        <Button size="sm" variant="outline">View report</Button>
      </CardFooter>
    </Card>
  );
}

function Search() {
  return <Input type="search" placeholder="Search models…" aria-label="Search models" />;
}

function SystemPrompt() {
  return <Textarea rows={4} placeholder="You are a helpful assistant…" aria-label="System prompt" />;
}

function ApiBaseField() {
  return (
    <Field label="API base URL" description="Must start with https://">
      {(field) => (
        <Input id={field.id} aria-describedby={field.describedBy} invalid={field.invalid} placeholder="https://api.example.com" />
      )}
    </Field>
  );
}

function ProviderSelect() {
  const [provider, setProvider] = createSignal("anthropic");
  return (
    <Select
      label="Provider"
      value={provider()}
      onChange={setProvider}
      options={[
        { value: "anthropic", label: "Anthropic" },
        { value: "openai", label: "OpenAI" },
        { value: "opencode-go", label: "OpenCode Go" },
      ]}
    />
  );
}

function ProviderCombobox() {
  const [provider, setProvider] = createSignal("anthropic");
  return (
    <div class="w-full max-w-xs">
      <Combobox
        label="Provider"
        placeholder="Search providers..."
        value={provider()}
        onChange={setProvider}
        options={[
          { value: "anthropic", label: "Anthropic", description: "Claude models" },
          { value: "openai", label: "OpenAI", description: "GPT models" },
          { value: "opencode-go", label: "OpenCode Go", description: "Community proxy" },
          { value: "lmstudio", label: "LM Studio", description: "Local runtime" },
        ]}
      />
    </div>
  );
}

function LanguagePickerPreview() {
  const [locale, setLocale] = createSignal("en");
  const active = () =>
    DEFAULT_LANGUAGES.find((lang) => lang.code === locale()) ?? DEFAULT_LANGUAGES[0];
  return (
    <div class="flex flex-wrap items-center gap-3">
      <LanguagePicker value={locale()} onChange={(code) => setLocale(code)} align="start" />
      <LanguagePicker value={locale()} onChange={(code) => setLocale(code)} variant="compact" align="start" />
      <LanguagePicker value={locale()} onChange={(code) => setLocale(code)} variant="icon" align="start" />
      <Badge variant="outline">
        {active()?.code ?? locale()} · {(active()?.dir ?? "ltr").toUpperCase()}
      </Badge>
    </div>
  );
}

function StreamingToggle() {
  const [enabled, setEnabled] = createSignal(true);
  return <Switch label="Stream responses" checked={enabled()} onChange={setEnabled} />;
}

function Consent() {
  return <Checkbox label="Allow tool calls" defaultChecked />;
}

function RoutingModeRadioGroup() {
  const [mode, setMode] = createSignal("auto");
  return (
    <RadioGroup
      label="Routing mode"
      description="Choose how requests are routed across models."
      value={mode()}
      onChange={setMode}
    >
      <RadioGroupItem value="auto" label="Auto" description="Follow the active fallback ladder" />
      <RadioGroupItem value="strict" label="Strict" description="Pin requests to the selected model" />
      <RadioGroupItem value="local" label="Local only" description="Prefer on-device models" />
    </RadioGroup>
  );
}

function CompactRadioInputs() {
  const name = createUniqueId();
  const [selected, setSelected] = createSignal("primary");
  return (
    <div class="flex flex-wrap items-center gap-4">
      <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground">
        <RadioInput
          name={name}
          value="primary"
          checked={selected() === "primary"}
          onChange={() => setSelected("primary")}
        />
        Primary route
      </label>
      <label class="inline-flex cursor-pointer items-center gap-2 text-sm text-foreground">
        <RadioInput
          name={name}
          value="fallback"
          checked={selected() === "fallback"}
          onChange={() => setSelected("fallback")}
        />
        Fallback route
      </label>
      <Badge variant="outline">{selected()}</Badge>
    </div>
  );
}

function TemperatureSlider() {
  const [temperature, setTemperature] = createSignal([40]);
  const [windowRange, setWindowRange] = createSignal([20, 80]);
  return (
    <div class="grid w-full max-w-xs gap-4">
      <Slider
        label="Temperature"
        min={0}
        max={100}
        step={5}
        value={temperature()}
        onChange={setTemperature}
        showValue
        formatValue={([v]) => `${((v ?? 0) / 100).toFixed(2)}`}
      />
      <Slider
        label="Token window"
        min={0}
        max={100}
        step={5}
        value={windowRange()}
        onChange={setWindowRange}
        showValue
        formatValue={([lo, hi]) => `${lo ?? 0}% - ${hi ?? 0}%`}
      />
    </div>
  );
}

function ContextRangeInput() {
  const [tokens, setTokens] = createSignal(350);
  return (
    <div class="grid w-full max-w-xs gap-1.5">
      <div class="flex items-center justify-between text-xs text-muted-foreground">
        <span>Max output tokens</span>
        <span class="font-medium tabular-nums text-foreground">{tokens()}</span>
      </div>
      <RangeInput
        aria-label="Max output tokens"
        min={50}
        max={500}
        step={10}
        value={tokens()}
        onInput={(e) => setTokens(Number(e.currentTarget.value))}
      />
    </div>
  );
}

function AccentColorInput() {
  const [color, setColor] = createSignal("#3b82f6");
  return (
    <div class="flex items-center gap-3">
      <ColorInput
        aria-label="Accent color"
        value={color()}
        onInput={(e) => setColor(e.currentTarget.value)}
      />
      <Badge variant="outline" class="font-mono">
        {color()}
      </Badge>
    </div>
  );
}

function AvatarFileInput() {
  const [names, setNames] = createSignal<string[]>([]);
  return (
    <div class="flex flex-wrap items-center gap-3">
      <FileInput
        accept="image/png,image/jpeg"
        onFiles={(files) => setNames(files.map((file) => file.name))}
      />
      <span class="text-xs text-muted-foreground">
        {names().length > 0 ? names().join(", ") : "PNG or JPEG"}
      </span>
    </div>
  );
}

function DocumentFileDropzone() {
  const [names, setNames] = createSignal<string[]>([]);
  return (
    <FileDropzone
      multiple
      accept=".pdf,.txt,.md"
      title="Drop documents here"
      description={names().length > 0 ? names().join(", ") : "Click or drag files to upload"}
      onFiles={(files) => setNames(files.map((file) => file.name))}
      class="max-w-sm"
    />
  );
}

function InstallTabs() {
  return (
    <Tabs defaultValue="npm" class="w-full max-w-xs">
      <TabsList>
        <TabsTrigger value="npm">npm</TabsTrigger>
        <TabsTrigger value="bun">bun</TabsTrigger>
      </TabsList>
      <TabsContent value="npm">npm install @pelen/kit</TabsContent>
      <TabsContent value="bun">bun add @pelen/kit</TabsContent>
    </Tabs>
  );
}

function RouteDetails() {
  return (
    <Collapsible defaultOpen class="w-full max-w-sm self-start rounded-lg border border-border bg-card">
      <CollapsibleTrigger class="group flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent/60">
        <span>Fallback ladder</span>
        <IconChevronRight
          size={14}
          class="shrink-0 text-muted-foreground transition-transform duration-150 group-data-[expanded]:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent class="border-t border-border px-3 py-2 text-sm text-muted-foreground">
        anthropic → openai → opencode-go
      </CollapsibleContent>
    </Collapsible>
  );
}

function LogScrollArea() {
  const entries = [
    "09:00:01 Router initialized",
    "09:00:02 Provider anthropic ready",
    "09:00:03 Provider openai ready",
    "09:00:04 Streaming session started",
    "09:00:05 First token delivered (180 ms)",
    "09:00:06 Tool search_docs completed",
    "09:00:07 Usage ledger updated",
    "09:00:08 Stream closed cleanly",
  ];
  return (
    <ScrollArea
      class="h-36 w-full max-w-xs rounded-md border border-border bg-card p-3"
      role="region"
      aria-label="Router events"
      tabIndex={0}
    >
      <div class="grid divide-y divide-border text-xs text-foreground">
        {entries.map((entry) => (
          <div class="py-1.5 font-mono text-muted-foreground">{entry}</div>
        ))}
      </div>
      <ScrollBar orientation="vertical" />
    </ScrollArea>
  );
}

function HorizontalScrollBarPreview() {
  const providers = [
    "Anthropic",
    "OpenAI",
    "Google Gemini",
    "OpenCode Go",
    "LM Studio",
    "Scripted Provider",
  ];
  return (
    <ScrollArea
      orientation="horizontal"
      class="w-full max-w-xs rounded-md border border-border bg-card p-3"
      role="region"
      aria-label="Provider strip"
      tabIndex={0}
    >
      <div class="flex w-max items-center gap-2">
        {providers.map((provider) => (
          <Badge variant="secondary">{provider}</Badge>
        ))}
      </div>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}

function ConfirmReset() {
  return (
    <Dialog>
      <DialogTrigger class={buttonVariants({ variant: "outline" })}>Reset settings</DialogTrigger>
      <DialogContent>
        <PreviewPortalTheme>
          <DialogHeader>
            <DialogTitle>Reset to defaults?</DialogTitle>
            <DialogDescription>The model override will be removed.</DialogDescription>
          </DialogHeader>
          <DialogFooter>Changes apply immediately.</DialogFooter>
        </PreviewPortalTheme>
      </DialogContent>
    </Dialog>
  );
}

function FiltersDrawer() {
  return (
    <Sheet>
      <SheetTrigger class={buttonVariants({ variant: "outline" })}>Open filters</SheetTrigger>
      <SheetContent side="right">
        <PreviewPortalTheme>
          <SheetTitle>Filters</SheetTitle>
          <Checkbox label="Vision" defaultChecked />
          <Checkbox label="Tool calls" defaultChecked />
          <Checkbox label="JSON output" />
          <SheetClose class={buttonVariants()}>Done</SheetClose>
        </PreviewPortalTheme>
      </SheetContent>
    </Sheet>
  );
}

function RouteInfo() {
  return (
    <Popover>
      <PopoverTrigger class={buttonVariants({ variant: "outline" })}>Route details</PopoverTrigger>
      <PopoverContent aria-label="Route details">
        <PreviewPortalTheme>anthropic → openai → opencode-go</PreviewPortalTheme>
      </PopoverContent>
    </Popover>
  );
}

function SessionMenu() {
  const showToast = usePreviewToast();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger class={buttonVariants({ variant: "outline" })}>Session</DropdownMenuTrigger>
      <DropdownMenuContent>
        <PreviewPortalTheme>
          <DropdownMenuLabel>Chat session</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => showToast({ title: "Rename selected" })}>Rename</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => showToast({ title: "Delete selected" })}>Delete</DropdownMenuItem>
        </PreviewPortalTheme>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Hint() {
  return (
    <Tooltip>
      <TooltipTrigger class={buttonVariants({ variant: "outline" })}>Hover me</TooltipTrigger>
      <TooltipContent>
        <PreviewPortalTheme>Routes through the first ready provider</PreviewPortalTheme>
      </TooltipContent>
    </Tooltip>
  );
}

function CooldownNotice() {
  return (
    <Alert variant="warning">
      <AlertTitle>Provider cooling down</AlertTitle>
      <AlertDescription>Requests fall back to the next provider in the ladder.</AlertDescription>
    </Alert>
  );
}

function NoChats() {
  return (
    <EmptyState
      icon={<IconMessage size={24} />}
      title="No conversations yet"
      description="Start a chat to see it here."
      action={<Button size="sm">New chat</Button>}
    />
  );
}

function LoadingRow() {
  return (
    <div class="flex items-center gap-3">
      <Skeleton class="size-10 rounded-full" />
      <div class="grid gap-2">
        <Skeleton class="h-4 w-40" />
        <Skeleton class="h-4 w-24" />
      </div>
    </div>
  );
}

function Loading() {
  return <Spinner label="Loading models" size={20} />;
}

function ProvidersTable() {
  return (
    <Table>
      <TableCaption>Fallback ladder</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Provider</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>anthropic</TableCell>
          <TableCell>ready</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

function SendHint() {
  return (
    <p class="text-sm">
      Press <Kbd>Enter</Kbd> to send, <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd> for a new line.
    </p>
  );
}

function CopyAction() {
  const showToast = usePreviewToast();
  return (
    <IconButton label="Copy to clipboard" onClick={() => void copyText("pelen", "Copied to clipboard", showToast)}>
      <IconCopy />
    </IconButton>
  );
}

function EmailField() {
  const id = createUniqueId();
  return <div class="grid gap-2"><Label for={id}>Email</Label><Input id={id} type="email" placeholder="you@example.com" /></div>;
}

function SaveButton() {
  const showToast = usePreviewToast();
  // The site mounts one global Toaster; duplicate regions would repeat announcements.
  return <Button onClick={() => showToast({ title: "Saved", description: "Model override updated.", variant: "success" })}>Save</Button>;
}

const SAMPLE_CODE = `import { anthropic, openai, pelen } from "@pelen/kit/ai";

export const router = pelen()
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .fallback("anthropic", "openai")
  .build();`;

function CodeBlockPreview() {
  return (
    <CodeBlock
      class="w-full max-w-xl"
      language="ts"
      filename="router.ts"
      showLineNumbers
      code={SAMPLE_CODE}
    />
  );
}

interface RouteRow {
  id: string;
  provider: string;
  model: string;
  latencyMs: number;
  status: "ready" | "cooldown";
}

const DEMO_TABLE_ROWS: RouteRow[] = [
  { id: "r1", provider: "Anthropic", model: "claude-sonnet-5-5", latencyMs: 410, status: "ready" },
  { id: "r2", provider: "OpenAI", model: "gpt-6-luna", latencyMs: 280, status: "cooldown" },
  { id: "r3", provider: "OpenCode Go", model: "glm-5.4", latencyMs: 350, status: "ready" },
  // docs-check-ignore model-ids: LM Studio serves a user-chosen local model; its ID is custom, not a Known Model
  { id: "r4", provider: "LM Studio", model: "qwen3-14b", latencyMs: 195, status: "ready" },
];

const DEMO_TABLE_COLUMNS: DataTableColumn<RouteRow>[] = [
  { key: "provider", header: "Provider", sortable: true },
  { key: "model", header: "Model", sortable: true, cell: (row) => <code class="text-xs">{row.model}</code> },
  { key: "latencyMs", header: "Latency", align: "right", sortable: true, cell: (row) => `${row.latencyMs} ms` },
  {
    key: "status",
    header: "Status",
    sortable: true,
    cell: (row) => <Badge variant={row.status === "ready" ? "success" : "warning"}>{row.status}</Badge>,
  },
];

function DataTablePreview() {
  const showToast = usePreviewToast();
  return (
    <DataTable
      class="w-full"
      rows={DEMO_TABLE_ROWS}
      columns={DEMO_TABLE_COLUMNS}
      getRowId={(row) => row.id}
      searchable
      searchPlaceholder="Filter providers or models…"
      densityToggle
      onRowClick={(row) => showToast({ title: `${row.provider} · ${row.model}`, description: `${row.latencyMs} ms` })}
    />
  );
}

function SequenceCardPreview() {
  const [orientation, setOrientation] = createSignal<"vertical" | "horizontal">("vertical");
  return (
    <div class="grid w-full max-w-xl gap-3">
      <div class="flex gap-2">
        <Button size="sm" variant={orientation() === "vertical" ? "default" : "outline"} onClick={() => setOrientation("vertical")}>
          Vertical
        </Button>
        <Button size="sm" variant={orientation() === "horizontal" ? "default" : "outline"} onClick={() => setOrientation("horizontal")}>
          Horizontal
        </Button>
      </div>
      <SequenceCard snapshot={demoSequenceSnapshot} orientation={orientation()} />
    </div>
  );
}

function MetricCardPreview() {
  return (
    <div class="grid w-full max-w-2xl gap-3 sm:grid-cols-2">
      <MetricCard
        label="Pass Rate"
        value="92.9%"
        delta="+7.2%"
        deltaTone="positive"
        subtitle="95% CI: 80.5% – 98.5%"
        trend={[76, 81, 84, 86, 89, 92.9]}
      />
      <MetricCard
        label="p50 Latency"
        value="310 ms"
        delta="-120 ms"
        deltaTone="positive"
        subtitle="Budget ceiling: 800 ms"
        trend={[480, 440, 410, 360, 330, 310]}
      />
    </div>
  );
}

function ProgressBarPreview() {
  const [completed, setCompleted] = createSignal(21);
  return (
    <div class="grid w-full max-w-md gap-4">
      <ProgressBar label="Evaluation run" value={completed()} max={42} showValue tone="primary" />
      <ProgressBar
        label="Centered percentage"
        value={completed()}
        max={42}
        valuePosition="center"
        tone="primary"
      />
      <ProgressBar
        label="Centered fraction"
        value={completed()}
        max={42}
        valueFormat="fraction"
        valuePosition="center"
        tone="success"
      />
      <ProgressBar
        ariaLabel="Compact batch progress"
        value={completed()}
        max={42}
        valueFormat="fraction"
        valuePosition="center"
        size="sm"
        tone="info"
      />
      <ProgressBar
        label="Outcome breakdown"
        showValue
        segments={[
          { label: "Passed", value: completed(), tone: "success" },
          { label: "Failed", value: Math.max(0, 40 - completed()), tone: "destructive" },
          { label: "Skipped", value: Math.min(2, Math.max(0, 42 - completed())), tone: "muted" },
        ]}
      />
      <div class="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => setCompleted((v) => Math.max(0, v - 6))}>
          -6 passed
        </Button>
        <Button size="sm" variant="outline" onClick={() => setCompleted((v) => Math.min(42, v + 6))}>
          +6 passed
        </Button>
      </div>
    </div>
  );
}

function BarChartPreview() {
  const showToast = usePreviewToast();
  const [orientation, setOrientation] = createSignal<"horizontal" | "vertical">("horizontal");
  const [barWidth, setBarWidth] = createSignal<number | undefined>(undefined);
  return (
    <div class="grid w-full max-w-xl gap-3">
      <div class="flex flex-wrap gap-2">
        <Button size="sm" variant={orientation() === "horizontal" ? "default" : "outline"} onClick={() => setOrientation("horizontal")}>
          Horizontal
        </Button>
        <Button size="sm" variant={orientation() === "vertical" ? "default" : "outline"} onClick={() => setOrientation("vertical")}>
          Vertical
        </Button>
        <Button size="sm" variant={barWidth() === undefined ? "secondary" : "outline"} onClick={() => setBarWidth(undefined)}>
          Auto width
        </Button>
        <Button size="sm" variant={barWidth() === 8 ? "secondary" : "outline"} onClick={() => setBarWidth(8)}>
          Narrow (8)
        </Button>
        <Button size="sm" variant={barWidth() === 32 ? "secondary" : "outline"} onClick={() => setBarWidth(32)}>
          Wide (32)
        </Button>
      </div>
      <BarChart
        title="Scorer Pass Rates"
        orientation={orientation()}
        barWidth={barWidth()}
        maxValue={100}
        formatValue={(v) => `${v}%`}
        thresholdLine={{ value: 85, label: "Target 85%" }}
        onBarSelect={(item) => showToast({ title: item.label, description: `${item.value ?? 0}% pass rate` })}
        data={[
          { id: "schema", label: "JSON Schema", value: 98 },
          { id: "latency", label: "Latency Budget", value: 93 },
          { id: "guardrail", label: "Guardrail Gate", value: 95 },
          { id: "judge", label: "Judge Panel", value: 88 },
        ]}
      />
    </div>
  );
}

const DEMO_DIFF_BEFORE = JSON.stringify(
  { label: "unknown", confidence: 0.42, refusal: false, route: "anthropic/claude-haiku-4-5" },
  null,
  2,
);

const DEMO_DIFF_AFTER = JSON.stringify(
  { label: "refusal", confidence: 0.96, refusal: true, route: "anthropic/claude-sonnet-5-5" },
  null,
  2,
);

function DiffViewPreview() {
  const [mode, setMode] = createSignal<"unified" | "split">("split");
  return (
    <div class="grid w-full max-w-2xl gap-3">
      <div class="flex gap-2">
        <Button size="sm" variant={mode() === "unified" ? "default" : "outline"} onClick={() => setMode("unified")}>
          Unified
        </Button>
        <Button size="sm" variant={mode() === "split" ? "default" : "outline"} onClick={() => setMode("split")}>
          Split
        </Button>
      </div>
      <DiffView
        mode={mode()}
        format="json"
        beforeLabel="Baseline v1"
        afterLabel="Candidate v2"
        before={DEMO_DIFF_BEFORE}
        after={DEMO_DIFF_AFTER}
      />
    </div>
  );
}

function CompareBarPreview() {
  return (
    <div class="grid w-full max-w-md gap-3">
      <CompareBar label="Pass rate" delta={0.072} maxAbsDelta={0.25} />
      <CompareBar label="Average score" delta={0.048} maxAbsDelta={0.25} />
      <CompareBar
        label="p50 latency"
        delta={-135}
        maxAbsDelta={300}
        invertTone
        formatDelta={(d) => `${d > 0 ? "+" : ""}${d} ms`}
      />
      <CompareBar
        label="Cost / run"
        delta={0.004}
        maxAbsDelta={0.02}
        invertTone
        formatDelta={(d) => `${d > 0 ? "+" : ""}$${d.toFixed(3)}`}
      />
    </div>
  );
}

export const primitivesPreviews: Record<string, Component> = {
  "button": Actions,
  "badge": Statuses,
  "card": UsageCard,
  "input": Search,
  "textarea": SystemPrompt,
  "field": ApiBaseField,
  "select": ProviderSelect,
  "combobox": ProviderCombobox,
  "language-picker": LanguagePickerPreview,
  "switch": StreamingToggle,
  "checkbox": Consent,
  "radio-group": RoutingModeRadioGroup,
  "radio-input": CompactRadioInputs,
  "slider": TemperatureSlider,
  "range-input": ContextRangeInput,
  "color-input": AccentColorInput,
  "file-input": AvatarFileInput,
  "file-dropzone": DocumentFileDropzone,
  "tabs": InstallTabs,
  "collapsible": RouteDetails,
  "scroll-area": LogScrollArea,
  "scroll-bar": HorizontalScrollBarPreview,
  "dialog": ConfirmReset,
  "sheet": FiltersDrawer,
  "popover": RouteInfo,
  "dropdown-menu": SessionMenu,
  "tooltip": Hint,
  "alert": CooldownNotice,
  "empty-state": NoChats,
  "skeleton": LoadingRow,
  "spinner": Loading,
  "table": ProvidersTable,
  "kbd": SendHint,
  "icon-button": CopyAction,
  label: EmailField,
  toast: SaveButton,
  "code-block": CodeBlockPreview,
  "data-table": DataTablePreview,
  "sequence-card": SequenceCardPreview,
  "metric-card": MetricCardPreview,
  "progress-bar": ProgressBarPreview,
  "bar-chart": BarChartPreview,
  "diff-view": DiffViewPreview,
  "compare-bar": CompareBarPreview,
};
