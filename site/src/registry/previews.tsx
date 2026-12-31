import type { UiMessage, UsageClient, UsageSnapshot } from "@pelen/kit/chat";
import {
  AiCapabilityCard,
  AiSettingsPanel,
  Alert,
  AlertDescription,
  AlertTitle,
  AppHeader,
  AppShell,
  AssetGrid,
  AttachmentStrip,
  AudioPlayer,
  Badge,
  BarChart,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ChatActivityIndicator,
  ChatComposer,
  ChatLauncher,
  ChatMessage,
  ChatPanel,
  ChatSessionList,
  ChatSettingsPanel,
  ChatSettingsProvider,
  ChatSidebar,
  ChatThread,
  Checkbox,
  CodeBlock,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ColorInput,
  Combobox,
  CompareBar,
  CostBadge,
  CpuCard,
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
  DiskCard,
  Divider,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  FloatingVadButton,
  EvalLab,
  FallbackLadderEditor,
  Field,
  FileDropzone,
  FileInput,
  GpuCard,
  Grid,
  HStack,
  HardwareCard,
  IconButton,
  IconCheck,
  IconChevronRight,
  IconCopy,
  IconMessage,
  IconMoreVertical,
  IconServer,
  ImageViewer,
  Input,
  Kbd,
  Label,
  LanguagePicker,
  Markdown,
  MediaCard,
  MetricCard,
  MobileBottomNav,
  MobileTopbar,
  ModelManager,
  ModelPicker,
  PageHeader,
  PelenApiProvider,
  PelenUiProvider,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ProgressBar,
  ProviderStatusList,
  RadioGroup,
  RadioGroupItem,
  RadioInput,
  RamCard,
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
  Sidebar,
  SidebarNav,
  Skeleton,
  Slider,
  Sparkline,
  Spinner,
  Switch,
  SystemStatusStrip,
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
  ThemeSwitcher,
  ToolCallPill,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TopNav,
  UsageCostPanel,
  VStack,
  VideoPlayer,
  VoiceSettingsCard,
  buttonVariants,
  cn,
  createMemoryModelStore,
  pelenEndpoints,
  toast,
  useChatSettings,
  usePelenApi,
  usePelenUi,
  useSidebar,
  type PelenUiLocale,
  type AiModelsController,
  type AiProviderDiscoveryState,
  type ChatPanelProps,
  type ChatSidebarMode,
  type ComposerAttachment,
  type DataTableColumn,
  type NavSection,
  type ShellLink,
  type ToastOptions,
} from "@pelen/kit/ui";
import { PALETTES } from "@pelen/kit/themes";
import type {
  AiCapabilityModel,
  AiCatalogModel,
  AiLadderCapability,
  AiLadderClient,
  AiLadderState,
  AiModelOverride,
  AiModelSettings,
  AiProviderModels,
  AiProviderStatus,
  AiSettingsClient,
  AiSettingsSnapshot,
  AiVoiceSettingsSnapshot,
} from "@pelen/kit/chat";
import {
  For,
  Show,
  createSignal,
  createUniqueId,
  onCleanup,
  splitProps,
  type Component,
} from "solid-js";
import { PreviewPortalTheme, scopeNextToastTheme, usePreviewTheme } from "../docs/theme-strip.js";
import { assetUrl } from "../lib/site.js";
import {
  createDemoChat,
  createDemoEvalClient,
  createDemoEvalCopilotTransport,
  demoImageItems,
  demoMediaItems,
  demoMessages,
  demoSequenceSnapshot,
  demoSessions,
  demoSnapshot,
  demoSuggestions,
  demoSystemHistory,
  demoSystemSnapshot,
  makeDemoSystemSnapshot,
  withOverride,
} from "./demo-data.js";
import { copyText } from "../lib/site.js";

function usePreviewToast(): (opts: ToastOptions) => number {
  const theme = usePreviewTheme();
  const pendingCleanups = new Map<number, () => void>();
  onCleanup(() => {
    for (const cancel of Array.from(pendingCleanups.values())) cancel();
    pendingCleanups.clear();
  });
  return (opts: ToastOptions) => {
    const id = toast(opts);
    if (theme) {
      let settled = false;
      const cancel = scopeNextToastTheme(id, theme, () => {
        settled = true;
        pendingCleanups.delete(id);
      });
      if (!settled) pendingCleanups.set(id, cancel);
    }
    return id;
  };
}

function Actions() {
  return (
    <div class="flex flex-wrap gap-2">
      <Button>Save changes</Button>
      <Button variant="outline">Cancel</Button>
      <Button variant="destructive" size="sm">Delete</Button>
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
    <Tabs defaultValue="npm">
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
    <Collapsible defaultOpen class="w-full max-w-sm rounded-lg border border-border bg-card">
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

function Divided() {
  return (
    <VStack gap="md" class="w-full max-w-sm">
      <p>Account</p>
      <Divider />
      <p>Billing</p>
    </VStack>
  );
}

function HStackPreview() {
  return (
    <HStack gap="sm" justify="between" wrap class="w-full max-w-md rounded-lg border border-border p-3">
      <span class="text-sm font-medium">Actions</span>
      <HStack gap="sm">
        <Button variant="outline" size="sm">Cancel</Button>
        <Button size="sm">Save</Button>
      </HStack>
    </HStack>
  );
}

function VStackPreview() {
  return (
    <VStack gap="md" class="w-full max-w-sm rounded-lg border border-border p-4">
      <Badge variant="secondary" class="w-fit">Workspace</Badge>
      <Divider />
      <p class="text-sm text-muted-foreground">Manage routing defaults and access policies.</p>
    </VStack>
  );
}

function GridPreview() {
  return (
    <Grid columns="auto" minItemWidth="15rem" gap="md" class="w-full max-w-4xl">
      <Card>
        <CardHeader><CardTitle>Latency</CardTitle></CardHeader>
        <CardContent>180 ms</CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Throughput</CardTitle></CardHeader>
        <CardContent>42 req/s</CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Uptime</CardTitle></CardHeader>
        <CardContent>99.98%</CardContent>
      </Card>
    </Grid>
  );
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

function Header() {
  return (
    <header class="flex items-center justify-between">
      <span class="font-semibold">My app</span>
      <ThemeSwitcher align="end" />
    </header>
  );
}

function Reply() {
  return <Markdown text={"**pelen** renders _safe_ Markdown.\n\n- lists\n- `code`\n- [links](https://example.com)"} />;
}

function SearchCall() {
  return (
    <ToolCallPill
      part={{ type: "tool", id: "call_1", name: "search_docs", args: { query: "chat sidebar" }, status: "done", summary: "3 results" }}
    />
  );
}

function Attachments() {
  const [files, setFiles] = createSignal<ComposerAttachment[]>([
    { id: "1", name: "report.pdf", size: 482_133, mimeType: "application/pdf", status: "ready" },
  ]);
  return <AttachmentStrip attachments={files()} onRemove={(id) => setFiles((all) => all.filter((f) => f.id !== id))} />;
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

const exampleNav = [{ title: "Workspace", items: [{ href: "/dashboard", label: "Dashboard" }, { href: "/assistant", label: "Assistant" }] }];

function ShellExample() {
  const [path, setPath] = createSignal("/dashboard");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <div class="w-full min-w-0 overflow-hidden rounded-lg border border-border">
      <AppShell brand={<span>Acme AI</span>} currentPath={path()} nav={exampleNav} link={Link} footer={null}
        class="min-h-56 [&>aside]:static [&>aside]:h-56 [&>aside]:w-32 [&>aside]:text-xs [&>div]:md:pl-0">
        <div class="p-3 text-sm">{path() === "/dashboard" ? "Dashboard" : "Assistant"}</div>
      </AppShell>
    </div>
  );
}

const collapsiblePreviewNav: NavSection[] = [
  {
    id: "workspace",
    title: "Workspace",
    collapsible: true,
    defaultOpen: true,
    items: [
      { href: "/dashboard", label: "Dashboard", match: "exact" },
      { href: "/assistant", label: "Assistant", match: "exact" },
    ],
  },
  {
    id: "components",
    title: "Components",
    collapsible: true,
    defaultOpen: true,
    items: [
      {
        id: "primitives",
        label: "Primitives",
        defaultOpen: true,
        children: [
          { href: "/components/button", label: "Button", match: "exact" },
          { href: "/components/collapsible", label: "Collapsible", match: "exact" },
        ],
      },
    ],
  },
];

function SidebarPanelBody() {
  const sidebar = useSidebar();
  return (
    <div class="flex h-full flex-col gap-3 p-4">
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-semibold text-foreground">Inspector</span>
        <Badge variant="outline">{sidebar?.poppedOut() ? "Popped out" : `${sidebar?.width() ?? 260}px`}</Badge>
      </div>
      <p class="text-xs text-muted-foreground">
        Drag the right edge past max width to pop into a draggable, resizable floating window, or drag back to the left edge to dock.
      </p>
      <div class="mt-auto flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => (sidebar?.poppedOut() ? sidebar.dock() : sidebar?.popOut())}
        >
          {sidebar?.poppedOut() ? "Dock" : "Pop out"}
        </Button>
      </div>
    </div>
  );
}

function SidebarPreview() {
  return (
    <div class="flex h-64 w-full overflow-hidden rounded-lg border border-border bg-card/30">
      <Sidebar
        side="left"
        mode="inline"
        minWidth={200}
        maxWidth={320}
        defaultWidth={240}
        collapsible
        popOut={{
          resizable: true,
          popupClass: "w-[var(--pelen-sidebar-popup-width,min(90vw,28rem))] h-[var(--pelen-sidebar-popup-height,18rem)]",
        }}
        label="Inspector"
      >
        <SidebarPanelBody />
      </Sidebar>
      <div class="flex flex-1 items-center justify-center p-4 text-xs text-muted-foreground">
        Main workspace
      </div>
    </div>
  );
}

function Navigation() {
  const [path, setPath] = createSignal("/components/collapsible");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return <SidebarNav currentPath={path()} nav={collapsiblePreviewNav} link={Link} />;
}

function Topbar() {
  const showToast = usePreviewToast();
  return <div class="w-full [&>header]:flex"><MobileTopbar brand={<span>Acme AI</span>} onMenu={() => showToast({ title: "Menu opened" })} actions={<ThemeSwitcher />} /></div>;
}

function HeaderExample() {
  const [path, setPath] = createSignal("/chat");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <div class="w-full min-w-0 overflow-hidden rounded-lg border border-border">
      <AppHeader
        brand={<span>Acme AI</span>}
        currentPath={path()}
        link={Link}
        nav={[
          { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
          { href: "/chat", label: "Assistant", icon: IconMessage },
        ]}
        actions={<ThemeSwitcher mode="popover" align="end" />}
        class="static"
      />
    </div>
  );
}

function TopNavExample() {
  const [path, setPath] = createSignal("/chat");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <TopNav
      currentPath={path()}
      link={Link}
      variant="pills"
      nav={[
        { href: "/", label: "Dashboard", icon: IconCheck, match: "exact" },
        { href: "/chat", label: "Assistant", icon: IconMessage },
      ]}
    />
  );
}

function BottomBarExample() {
  const [path, setPath] = createSignal("/chat");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <div class="w-full max-w-sm overflow-hidden rounded-lg border border-border [&>nav]:static [&>nav]:flex">
      <MobileBottomNav
        currentPath={path()}
        link={Link}
        publishInset={false}
        nav={[
          { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
          { href: "/chat", label: "AI Copilot", shortLabel: "Chat", icon: IconMessage },
        ]}
      />
    </div>
  );
}

function SettingsHeader() {
  const showToast = usePreviewToast();
  return <PageHeader title="Settings" description="Choose a model." actions={<Button size="sm" onClick={() => showToast({ title: "Saved" })}>Save</Button>} />;
}

function Composer() {
  const showToast = usePreviewToast();
  const [voiceState, setVoiceState] = createSignal<"idle" | "recording" | "transcribing">("idle");
  const [elapsedMs, setElapsedMs] = createSignal(0);
  const [files, setFiles] = createSignal<ComposerAttachment[]>([]);
  let intervalId: ReturnType<typeof setInterval> | undefined;
  let transcribeTimerId: ReturnType<typeof setTimeout> | undefined;
  const clearTimers = () => {
    if (intervalId !== undefined) {
      clearInterval(intervalId);
      intervalId = undefined;
    }
    if (transcribeTimerId !== undefined) {
      clearTimeout(transcribeTimerId);
      transcribeTimerId = undefined;
    }
  };
  onCleanup(clearTimers);
  const toggleVoice = () => {
    if (voiceState() === "idle") {
      clearTimers();
      setElapsedMs(0);
      setVoiceState("recording");
      const startedAt = Date.now();
      intervalId = setInterval(() => setElapsedMs(Date.now() - startedAt), 65);
    } else if (voiceState() === "recording") {
      clearTimers();
      setVoiceState("transcribing");
      transcribeTimerId = setTimeout(() => {
        setVoiceState("idle");
        setElapsedMs(0);
      }, 600);
    }
  };
  return (
    <ChatComposer class="w-full" onSend={(text) => showToast({ title: "Message sent", description: text })}
      attachments={files()} onRemoveAttachment={(id) => setFiles(all => all.filter(file => file.id !== id))}
      onAttach={(attached) => setFiles(all => [...all, ...Array.from(attached, file => ({ id: crypto.randomUUID(), name: file.name, size: file.size, mimeType: file.type, status: "ready" as const }))])}
      voice={{
        state: voiceState(),
        elapsedMs: elapsedMs(),
        onToggle: toggleVoice,
      }} />
  );
}

function Message() {
  return <ChatMessage message={demoMessages[1]!} />;
}

function Thread() {
  return <ChatThread messages={demoMessages} class="h-72 w-full" />;
}

function Sessions() {
  const [sessions, setSessions] = createSignal(demoSessions);
  const [active, setActive] = createSignal("s1");
  const [status, setStatus] = createSignal("");
  return (
    <div class="w-full max-w-xs overflow-hidden rounded-lg border border-border bg-card/40">
      <ChatSessionList
        sessions={sessions()}
        activeId={active()}
        onSelect={setActive}
        onNew={() => {
          const id = crypto.randomUUID();
          setSessions(all => [{ id, title: "New chat", updatedAt: Date.now(), messageCount: 0 }, ...all]);
          setActive(id);
        }}
        onRename={(id, title) => {
          setSessions(all => all.map(s => (s.id === id ? { ...s, title } : s)));
        }}
        sessionActions={(session) => [{
          id: "learn",
          label: "Learn from chat",
          onSelect: () => setStatus(`Learned from "${session.title}".`),
        }]}
        onDelete={(id) => {
          setSessions(all => all.filter(s => s.id !== id));
          if (active() === id) setActive("");
        }}
        onBulkDelete={(ids) => {
          const remove = new Set(ids);
          setSessions(all => all.filter(s => !remove.has(s.id)));
          if (remove.has(active())) setActive("");
        }}
        confirmDelete
      />
      <p role="status" class="min-h-8 border-t border-border px-3 py-2 text-xs text-muted-foreground">{status()}</p>
    </div>
  );
}

export function DemoChatPanel(props: Omit<ChatPanelProps, "chat"> & { initialMessages?: UiMessage[] }) {
  const [fixture, panel] = splitProps(props, ["initialMessages"]);
  const chat = createDemoChat(fixture.initialMessages);

  return (
    <ChatPanel
      chat={chat}
      title="Assistant · scripted"
      suggestions={demoSuggestions}
      class="h-96 w-full"
      {...panel}
    />
  );
}

function SidebarExample(props: { launcher?: boolean }) {
  const theme = usePreviewTheme();
  const [open, setOpen] = createSignal(false);
  const [mode, setMode] = createSignal<ChatSidebarMode>(props.launcher ? "overlay" : "push");
  const [width, setWidth] = createSignal(260);
  const chat = createDemoChat();
  const storageKey = "pelen-docs-width-" + createUniqueId();
  return <div
    data-theme={theme}
    class={cn("relative h-80 w-full overflow-hidden rounded-lg border border-border", theme && PALETTES[theme].scheme === "dark" && "dark")}
    style={theme ? { "color-scheme": PALETTES[theme].scheme } : undefined}
  >
    <div
      class="flex h-full flex-col md:pr-[var(--preview-chat-inset,0px)] md:transition-[padding-right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]"
      style={{ "--preview-chat-inset": open() && mode() === "push" ? `${width()}px` : "0px" }}
    >
      <div class="flex items-center justify-between border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <span>Your application</span>
        <Show when={!props.launcher}>
          <div class="flex gap-1">
            <Button size="sm" variant={mode() === "overlay" ? "default" : "ghost"} onClick={() => setMode("overlay")}>Overlay</Button>
            <Button size="sm" variant={mode() === "push" ? "default" : "ghost"} onClick={() => setMode("push")}>Push</Button>
          </div>
        </Show>
      </div>
      <div class="p-4 text-sm text-muted-foreground">
        {props.launcher ? (
          <span>Click the launcher to open the assistant.</span>
        ) : (
          <Button onClick={() => setOpen(true)}>Open sidebar</Button>
        )}
      </div>
    </div>
    <Show when={props.launcher}>
      <ChatLauncher open={open()} onOpen={() => setOpen(true)} draggable={false} class="absolute" />
    </Show>
    <ChatSidebar
      open={open()}
      mode={mode()}
      publishInset={false}
      onWidthChange={setWidth}
      onClose={() => setOpen(false)}
      onNewChat={() => chat.reset()}
      class="absolute h-full max-w-full"
      minWidth={180}
      maxWidth={360}
      defaultWidth={260}
      storageKey={storageKey}
    >
      <ChatPanel chat={chat} variant="drawer" suggestions={["Say hello"]} />
    </ChatSidebar>
  </div>;
}

export function DemoAiSettings() {
  const [snapshot, setSnapshot] = createSignal(demoSnapshot);
  return <AiSettingsPanel class="w-full" snapshot={snapshot()} onSaveOverride={override => { setSnapshot(s => withOverride(s, override)); }}
    onResetOverride={() => { setSnapshot(s => withOverride(s, null)); }} onRefresh={() => { setSnapshot(s => ({...s, updatedAt: new Date().toISOString()})); }} />;
}

const EMBEDDING_CATALOG: readonly AiCapabilityModel[] = [
  { provider: "openai", model: "text-embedding-3-small", label: "Text Embedding 3 Small", description: "Low-cost general-purpose text embeddings.", dimensions: 1536, default: true, capabilities: [] },
  { provider: "openai", model: "text-embedding-3-large", label: "Text Embedding 3 Large", description: "Higher-accuracy text embeddings.", dimensions: 3072, capabilities: [] },
  { provider: "lmstudio", model: "text-embedding-nomic-embed-text-v1.5", label: "Nomic Embed Text v1.5", description: "Runs on your own machine.", dimensions: 768, loaded: false, default: true, capabilities: [] },
];

/** In-memory AI Settings client whose embedding ladder can be edited, without a server. */
function createEmbeddingDemoClient(): AiSettingsClient {
  const deployment: AiModelOverride[] = [{ provider: "openai", model: "text-embedding-3-small" }];
  let saved: AiModelOverride[] | null = null;
  let revision = 0;
  const snapshot = (): AiSettingsSnapshot => {
    const routes = (saved ?? deployment).map((route) => ({ ...route, state: "ready" as const }));
    return {
      ...demoSnapshot,
      capabilities: {
        embedding: {
          editable: true,
          effective: { provider: routes[0]!.provider, model: routes[0]!.model },
          effectiveStatus: { state: "ready" },
          override: null,
          providers: [
            { id: "openai", label: "OpenAI", state: "ready", defaultModel: "text-embedding-3-small" },
            { id: "lmstudio", label: "LM Studio", state: "ready", defaultModel: "text-embedding-nomic-embed-text-v1.5" },
          ],
          catalog: [...EMBEDDING_CATALOG],
          routes,
          ladder: { revision: String(revision), deployment, saved, invalid: false },
        },
      },
    };
  };
  const models = (capability: AiLadderCapability, provider: string) => Promise.resolve({
    capability,
    provider,
    models: EMBEDDING_CATALOG
      .filter((entry) => entry.provider === provider)
      .map((entry) => ({ ...entry, source: "catalog" as const })),
    issues: [],
    checkedAt: null,
  });
  return {
    get: () => Promise.resolve(snapshot()),
    save: () => Promise.resolve(snapshot()),
    reset: () => Promise.resolve(snapshot()),
    capabilities: {
      save: ({ routes }) => {
        saved = routes && [...routes];
        revision += 1;
        return Promise.resolve(snapshot());
      },
      models,
      refreshModels: models,
    },
  };
}

function AiCapabilityCardPreview() {
  const client = createEmbeddingDemoClient();
  return <AiCapabilityCard class="w-full" capability="embedding" client={client} />;
}

function Picker() {
  const [snapshot, setSnapshot] = createSignal(demoSnapshot);
  return <ModelPicker source={snapshot().source} current={snapshot().override} quickPicks={snapshot().quickPicks} catalog={snapshot().catalog}
    onSave={override => {setSnapshot(s => withOverride(s, override));}} onReset={() => {setSnapshot(s => withOverride(s, null));}} />;
}

function ModelManagerPreview() {
  const showToast = usePreviewToast();
  const providers: readonly AiProviderStatus[] = [
    { id: "anthropic", label: "Anthropic", state: "ready", ladderIndex: 0 },
    { id: "openai", label: "OpenAI", state: "ready", ladderIndex: 1 },
    { id: "gemini", label: "Google Gemini", state: "ready", ladderIndex: 2 },
  ];
  const catalog: readonly AiCatalogModel[] = [
    { provider: "anthropic", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", capabilities: ["vision", "tools", "json"] },
    { provider: "anthropic", model: "claude-haiku-4-5", label: "Claude Haiku 4.5", capabilities: ["vision", "tools"] },
    { provider: "openai", model: "gpt-6.2-sol", label: "GPT-6.2 Sol", capabilities: ["vision", "tools", "json"] },
    { provider: "openai", model: "gpt-6-luna", label: "GPT-6 Luna", capabilities: ["tools", "json"] },
    { provider: "gemini", model: "gemini-3.8-flash", label: "Gemini 3.8 Flash", capabilities: ["vision", "tools", "json"] },
  ];
  const makeResult = (provider: string, checkedAt: string): AiProviderModels => ({
    provider,
    models: catalog
      .filter((entry) => entry.provider === provider)
      .map((entry) => ({
        ...entry,
        source: entry.model === "gpt-6.2-sol" || entry.model === "gemini-3.8-flash" ? "live" : "catalog",
      })),
    issues: [],
    checkedAt,
  });
  const initialCheckedAt = new Date().toISOString();
  const [entries, setEntries] = createSignal<Record<string, AiProviderDiscoveryState>>({
    anthropic: { result: makeResult("anthropic", initialCheckedAt), loading: false, refreshing: false, failed: false },
    openai: { result: makeResult("openai", initialCheckedAt), loading: false, refreshing: false, failed: false },
    gemini: { result: makeResult("gemini", initialCheckedAt), loading: false, refreshing: false, failed: false },
  });
  const [disabled, setDisabled] = createSignal<readonly AiModelOverride[]>([
    { provider: "anthropic", model: "claude-haiku-4-5" },
  ]);
  const modelSettings = (): AiModelSettings => ({
    editable: true,
    disabled: disabled(),
    inUse: [
      { provider: "anthropic", model: "claude-sonnet-5-5", usedBy: "ladder" },
      { provider: "openai", model: "gpt-6-luna", usedBy: "override" },
    ],
  });
  const models: AiModelsController = {
    entry: (provider) => entries()[provider] ?? { loading: false, refreshing: false, failed: false },
    ensure: () => {},
    async refresh(provider) {
      const checkedAt = new Date().toISOString();
      setEntries((prev) => ({
        ...prev,
        [provider]: { result: makeResult(provider, checkedAt), loading: false, refreshing: false, failed: false },
      }));
    },
    async setEnabled({ provider, model, enabled }) {
      setDisabled((prev) => {
        const rest = prev.filter((item) => !(item.provider === provider && item.model === model));
        return enabled ? rest : [...rest, { provider, model }];
      });
      showToast({ title: enabled ? "Model enabled" : "Model disabled", description: `${provider}/${model}` });
      return true;
    },
    pending: () => false,
    error: () => undefined,
  };
  return (
    <ModelManager
      class="w-full"
      providers={providers}
      catalog={catalog}
      modelSettings={modelSettings()}
      models={models}
    />
  );
}

function Providers() {
  const showToast = usePreviewToast();
  return <ProviderStatusList ladder={demoSnapshot.ladder} providers={demoSnapshot.providers} onRefresh={() => { showToast({ title: "Status refreshed" }); }} />;
}

function LadderEditorPreview() {
  const showToast = usePreviewToast();
  let rev = 1;
  const deployment = [
    { provider: "anthropic", model: "claude-sonnet-5-5" },
    { provider: "openai", model: "gpt-6-luna" },
    { provider: "opencode-go", model: "glm-5.4" },
  ];
  const [state, setState] = createSignal<AiLadderState>({
    revision: `rev-${rev}`,
    deployment,
    saved: null,
    invalid: false,
  });
  const modelsFor = (provider: string) => ({
    provider,
    models: demoSnapshot.catalog
      .filter((entry) => entry.provider === provider)
      .map((entry) => ({
        ...entry,
        source: (entry.provider === "anthropic" ? "live" : "catalog") as "live" | "catalog",
      })),
    issues: [],
    checkedAt: new Date().toISOString(),
  });
  const client: AiLadderClient = {
    async save(input) {
      rev += 1;
      const next: AiLadderState = {
        revision: `rev-${rev}`,
        deployment,
        saved: input.routes ? [...input.routes] : null,
        invalid: false,
      };
      setState(next);
      showToast({ title: input.routes ? "Fallback ladder saved" : "Fallback ladder reset" });
      return { ...demoSnapshot, ladderSettings: next, updatedAt: new Date().toISOString() };
    },
    async models(provider) {
      return modelsFor(provider);
    },
    async refreshModels(provider) {
      return modelsFor(provider);
    },
  };
  return (
    <FallbackLadderEditor
      class="w-full"
      state={state()}
      providers={demoSnapshot.providers}
      activeOverride={null}
      client={client}
    />
  );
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

function AudioPlayerPreview() {
  const samplePeaks = [0.24, 0.42, 0.68, 0.85, 0.74, 0.52, 0.64, 0.92, 0.79, 0.58, 0.46, 0.71, 0.88, 0.62, 0.49, 0.35];
  return (
    <div class="flex w-full max-w-lg flex-col gap-3">
      <AudioPlayer
        class="w-full"
        src={assetUrl("media/demo-audio.mp3")}
        title="Anchor of the Soul"
        subtitle="Instrumental · 112 kbps stereo"
        durationSec={12}
        downloadName="anchor-of-the-soul.mp3"
        peaks={samplePeaks}
      />
      <AudioPlayer
        class="w-full"
        src={assetUrl("media/demo-audio.mp3")}
        layout="minimal"
        title="Anchor of the Soul (Minimal)"
        subtitle="Single-row compact layout"
        durationSec={12}
        downloadName="anchor-of-the-soul.mp3"
        peaks={samplePeaks}
      />
    </div>
  );
}

function ImageViewerPreview() {
  const [open, setOpen] = createSignal(false);
  const [index, setIndex] = createSignal(0);
  return (
    <div class="flex w-full max-w-lg flex-col gap-3">
      <div class="grid grid-cols-3 gap-2.5">
        <For each={demoImageItems}>
          {(img, idx) => (
            <button
              type="button"
              onClick={() => {
                setIndex(idx());
                setOpen(true);
              }}
              class="group relative aspect-video cursor-pointer overflow-hidden rounded-lg border border-border/80 bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={img.url}
                alt={img.alt ?? img.title ?? ""}
                class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
            </button>
          )}
        </For>
      </div>
      <div>
        <Button variant="outline" size="sm" onClick={() => { setIndex(0); setOpen(true); }}>
          Open lightbox ({demoImageItems.length} images)
        </Button>
      </div>
      <ImageViewer
        open={open()}
        onOpenChange={setOpen}
        images={demoImageItems}
        index={index()}
        onIndexChange={setIndex}
      />
    </div>
  );
}

function MediaCardPreview() {
  const showToast = usePreviewToast();
  const [selected, setSelected] = createSignal(false);
  const [status, setStatus] = createSignal("Approved");
  return (
    <div class="w-full max-w-xs">
      <MediaCard
        item={demoMediaItems[0]!}
        selectable
        selected={selected()}
        onSelectChange={setSelected}
        onOpen={(item) => showToast({ title: item.title, description: item.caption })}
        actions={
          <DropdownMenu placement="bottom-end">
            <DropdownMenuTrigger
              aria-label="Asset actions"
              class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <IconMoreVertical size={15} />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <PreviewPortalTheme>
                <DropdownMenuLabel>Asset</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => showToast({ title: "Copied link" })}>
                  Copy URL
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setStatus("Approved")}>
                  Mark approved
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setStatus("Needs review")}>
                  Flag for review
                </DropdownMenuItem>
              </PreviewPortalTheme>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        footer={
          <>
            <span class="text-xs text-muted-foreground">Status</span>
            <Badge variant={status() === "Approved" ? "secondary" : "outline"}>{status()}</Badge>
          </>
        }
      />
    </div>
  );
}

function AssetGridPreview() {
  const showToast = usePreviewToast();
  const inThemeStrip = usePreviewTheme() !== undefined;
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set(["asset-1"]));
  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  return (
    <AssetGrid
      class={inThemeStrip ? "w-full sm:grid-cols-1 lg:grid-cols-1" : "w-full"}
      items={demoMediaItems}
      selectedIds={selected()}
      onToggleSelect={toggle}
      renderActions={(item) => (
        <DropdownMenu placement="bottom-end">
          <DropdownMenuTrigger
            aria-label={`Actions for ${item.title}`}
            class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <IconMoreVertical size={15} />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <PreviewPortalTheme>
              <DropdownMenuLabel>{item.kind.toUpperCase()}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => showToast({ title: item.title, description: "Copied asset URL" })}>
                Copy URL
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toggle(item.id)}>
                {selected().has(item.id) ? "Deselect" : "Select"}
              </DropdownMenuItem>
            </PreviewPortalTheme>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    />
  );
}

function ChatActivityPreview() {
  const [streaming, setStreaming] = createSignal(true);
  return (
    <div class="grid w-full max-w-md gap-3">
      <ChatActivityIndicator
        streaming={streaming()}
        label="Drafting reply…"
        steps={[
          { type: "tool", id: "t1", name: "search_docs", args: { query: "guardrails" }, status: "done", summary: "4 matches" },
          ...(streaming()
            ? [{ type: "tool" as const, id: "t2", name: "fetch_telemetry", args: { scope: "host" }, status: "running" as const, activityLabel: "Sampling system metrics…" }]
            : [{ type: "tool" as const, id: "t2", name: "fetch_telemetry", args: { scope: "host" }, status: "done" as const, summary: "CPU 38% · GPU 62%" }]),
        ]}
      />
      <div>
        <Button size="sm" variant="outline" onClick={() => setStreaming((v) => !v)}>
          {streaming() ? "Mark complete" : "Resume streaming"}
        </Button>
      </div>
    </div>
  );
}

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

function VideoPlayerPreview() {
  return (
    <div class="flex w-full max-w-xl flex-col gap-3">
      <VideoPlayer
        class="w-full"
        src={assetUrl("media/demo-clip.mp4")}
        poster={assetUrl("media/demo-poster.webp")}
        fps={24}
        durationSec={5}
        downloadName="autumn-forest.mp4"
        muted
      />
      <AudioPlayer
        class="w-full"
        src={assetUrl("media/demo-audio.mp3")}
        title="Anchor of the Soul"
        subtitle="Paired soundtrack · 112 kbps"
        durationSec={12}
        downloadName="anchor-of-the-soul.mp3"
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

/** Interactive offline Evaluation Lab preview for `/eval` and `/components/eval-lab` (zero network calls). */
export function DemoEvalLab() {
  const theme = usePreviewTheme();
  const client = createDemoEvalClient();
  const copilotTransport = theme ? undefined : createDemoEvalCopilotTransport();
  return (
    <EvalLab
      class="w-full"
      client={client}
      copilotTransport={copilotTransport}
      headingLevel={2}
      title="Evaluation Lab · Offline Preview"
      description="Runs completely in-memory with scripted datasets, scorers, baseline comparison, and Eval Copilot."
    />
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
        <CpuCard snapshot={latest()} history={history()} />
        <RamCard snapshot={latest()} history={history()} />
        <GpuCard snapshot={latest()} history={history()} />
        <DiskCard snapshot={latest()} />
      </div>
    </section>
  );
}

function ApiEndpoints() {
  const endpoints = pelenEndpoints(usePelenApi()?.apiBase);
  return (
    <div class="grid gap-2 text-sm">
      <code>POST {endpoints.chat}</code>
      <code>GET {endpoints.aiSettings}</code>
      <code>GET {endpoints.stream}</code>
    </div>
  );
}

function LocalizedSample() {
  const ui = usePelenUi();
  return (
    <div class="flex flex-wrap items-center gap-3 text-sm">
      <Badge variant="outline">{ui.locale()}</Badge>
      <CostBadge costUsd={1.25} tokens={4_200} />
      <span class="text-muted-foreground">{ui.messages().chat.newChat}</span>
    </div>
  );
}

function PelenUiProviderPreview() {
  const [locale, setLocale] = createSignal<PelenUiLocale>("en");
  return (
    <div class="grid gap-3">
      <div class="flex items-center gap-2">
        <Button
          size="sm"
          variant={locale() === "en" ? "default" : "outline"}
          onClick={() => setLocale("en")}
        >
          English
        </Button>
        <Button
          size="sm"
          variant={locale() === "de" ? "default" : "outline"}
          onClick={() => setLocale("de")}
        >
          Deutsch
        </Button>
      </div>
      <PelenUiProvider locale={locale()}>
        <LocalizedSample />
      </PelenUiProvider>
    </div>
  );
}

function CostBadgePreview() {
  return (
    <div class="flex flex-wrap items-center gap-2">
      <CostBadge costUsd={0.042} tokens={12_400} />
      <CostBadge costUsd={0.18} tokens={48_900} costIncomplete />
      <CostBadge costUsd={0} tokens={0} />
    </div>
  );
}

const DEMO_USAGE_SNAPSHOT: UsageSnapshot = {
  generatedAt: Date.now(),
  query: {},
  totals: {
    requests: 148,
    inputTokens: 412_000,
    outputTokens: 96_400,
    totalTokens: 508_400,
    cachedInputTokens: 164_000,
    estimatedCostUsd: 2.34,
  },
  byProvider: [
    {
      key: "anthropic",
      requests: 82,
      inputTokens: 240_000,
      outputTokens: 54_000,
      totalTokens: 294_000,
      cachedInputTokens: 112_000,
      estimatedCostUsd: 1.56,
    },
    {
      key: "openai",
      requests: 44,
      inputTokens: 118_000,
      outputTokens: 28_400,
      totalTokens: 146_400,
      cachedInputTokens: 38_000,
      estimatedCostUsd: 0.62,
    },
    {
      key: "gemini",
      requests: 22,
      inputTokens: 54_000,
      outputTokens: 14_000,
      totalTokens: 68_000,
      cachedInputTokens: 14_000,
      estimatedCostUsd: 0.16,
    },
  ],
  byModel: [
    {
      key: "claude-sonnet-5-5",
      requests: 82,
      inputTokens: 240_000,
      outputTokens: 54_000,
      totalTokens: 294_000,
      estimatedCostUsd: 1.56,
    },
    {
      key: "gpt-6-luna",
      requests: 44,
      inputTokens: 118_000,
      outputTokens: 28_400,
      totalTokens: 146_400,
      estimatedCostUsd: 0.62,
    },
    {
      key: "gemini-3.8-flash",
      requests: 22,
      inputTokens: 54_000,
      outputTokens: 14_000,
      totalTokens: 68_000,
      estimatedCostUsd: 0.16,
    },
  ],
  byScope: [
    {
      key: "chat",
      requests: 112,
      inputTokens: 310_000,
      outputTokens: 74_400,
      totalTokens: 384_400,
      estimatedCostUsd: 1.82,
    },
    {
      key: "eval",
      requests: 36,
      inputTokens: 102_000,
      outputTokens: 22_000,
      totalTokens: 124_000,
      estimatedCostUsd: 0.52,
    },
  ],
  budget: {
    mode: "warn",
    total: {
      spentUsd: 2.34,
      capUsd: 10,
      utilization: 0.234,
      exceeded: false,
      blocked: false,
    },
    providers: [
      {
        provider: "anthropic",
        spentUsd: 1.56,
        capUsd: 5,
        utilization: 0.312,
        exceeded: false,
        blocked: false,
      },
    ],
  },
};

function UsageCostPanelPreview() {
  const client: UsageClient = {
    get: async (query) => ({
      ...DEMO_USAGE_SNAPSHOT,
      generatedAt: Date.now(),
      query: query ?? {},
    }),
  };
  return <UsageCostPanel client={client} class="w-full" />;
}

const DEMO_VOICE_SETTINGS: AiVoiceSettingsSnapshot = {
  source: "defaults",
  editable: true,
  effective: { provider: "openai", model: "gpt-4o-mini-transcribe" },
  effectiveStatus: { state: "ready" },
  override: null,
  providers: [
    {
      id: "openai",
      kind: "openai",
      configured: true,
      state: "ready",
      defaultModel: "gpt-4o-mini-transcribe",
    },
    {
      id: "gemini",
      kind: "gemini",
      configured: false,
      state: "unconfigured",
      defaultModel: "gemini-4-hydrogen",
    },
  ],
  catalog: [
    {
      provider: "openai",
      model: "gpt-4o-mini-transcribe",
      label: "GPT-4o mini Transcribe",
      description: "Fast, low-cost speech-to-text.",
      default: true,
    },
    {
      provider: "openai",
      model: "gpt-4o-transcribe",
      label: "GPT-4o Transcribe",
      description: "High-accuracy speech-to-text.",
    },
    {
      provider: "gemini",
      model: "gemini-4-hydrogen",
      label: "Gemini 4 Hydrogen",
      description: "Fast multimodal audio transcription.",
      default: true,
    },
  ],
  routes: [
    { provider: "openai", model: "gpt-4o-mini-transcribe" },
    { provider: "gemini", model: "gemini-4-hydrogen" },
  ],
};

function VoiceSettingsCardPreview() {
  const [voiceSettings, setVoiceSettings] = createSignal<AiVoiceSettingsSnapshot>(DEMO_VOICE_SETTINGS);
  const store = createMemoryModelStore();
  return (
    <VoiceSettingsCard
      class="w-full"
      defaultMode="provider"
      persistMode={false}
      voiceSettings={voiceSettings()}
      allProviders={demoSnapshot.providers}
      onSaveVoiceOverride={(override) => {
        setVoiceSettings((prev) => ({
          ...prev,
          source: "override",
          override,
          effective: override,
        }));
      }}
      onResetVoiceOverride={() => {
        setVoiceSettings(DEMO_VOICE_SETTINGS);
      }}
      modelStore={store}
      detectLocalRuntime={async () => ({
        webgpuSupported: true,
        webgpuAdapterAvailable: true,
        wasmSupported: true,
        executionProvider: "webgpu",
        statusMessage: "WebGPU acceleration available.",
      })}
      downloadModel={async (model, opts) => {
        opts?.onProgress?.({
          modelId: model.id,
          fileRole: "encoder",
          fileUrl: model.files[0]?.url ?? "",
          fileIndex: 0,
          fileCount: model.files.length,
          fileLoadedBytes: model.totalBytes,
          fileTotalBytes: model.totalBytes,
          loadedBytes: model.totalBytes,
          totalBytes: model.totalBytes,
          percent: 100,
          fromCache: false,
        });
        for (const file of model.files) {
          await store.put(file.url, new Uint8Array([1, 2, 3]), file.contentType);
        }
        return {};
      }}
    />
  );
}

function ChatSettingsPanelPreview() {
  const [voiceSettings, setVoiceSettings] = createSignal<AiVoiceSettingsSnapshot>(DEMO_VOICE_SETTINGS);
  const store = createMemoryModelStore();
  return (
    <ChatSettingsPanel
      class="w-full"
      persist={false}
      voiceSettings={voiceSettings()}
      allProviders={demoSnapshot.providers}
      voiceClient={null}
      voiceCardProps={{
        defaultMode: "provider",
        persistMode: false,
        onSaveVoiceOverride: (override) => {
          setVoiceSettings((prev) => ({
            ...prev,
            source: "override",
            override,
            effective: override,
          }));
        },
        onResetVoiceOverride: () => {
          setVoiceSettings(DEMO_VOICE_SETTINGS);
        },
        modelStore: store,
        detectLocalRuntime: async () => ({
          webgpuSupported: true,
          webgpuAdapterAvailable: true,
          wasmSupported: true,
          executionProvider: "webgpu",
          statusMessage: "WebGPU acceleration available.",
        }),
      }}
    />
  );
}

function ChatSettingsSummary() {
  const settings = useChatSettings();
  return (
    <div class="flex flex-wrap items-center gap-2">
      <Badge variant={settings?.showFloatingButton() ? "default" : "outline"}>
        Launcher: {settings?.showFloatingButton() ? "On" : "Off"}
      </Badge>
      <Badge variant={settings?.allowAttachments() ? "default" : "outline"}>
        Uploads: {settings?.allowAttachments() ? "On" : "Off"}
      </Badge>
      <Badge variant={settings?.sttEnabled() ? "default" : "outline"}>
        STT: {settings?.sttEnabled() ? "On" : "Off"}
      </Badge>
    </div>
  );
}

function ChatSettingsProviderPreview() {
  return (
    <ChatSettingsProvider persist={false}>
      <div class="grid w-full gap-4">
        <ChatSettingsSummary />
        <ChatSettingsPanel
          voiceClient={null}
          voiceSettings={DEMO_VOICE_SETTINGS}
          allProviders={demoSnapshot.providers}
          voiceCardProps={{ defaultMode: "provider", persistMode: false }}
        />
      </div>
    </ChatSettingsProvider>
  );
}

function FloatingVadButtonPreview() {
  const [state, setState] = createSignal<"off" | "listening" | "speech">("off");
  const next = () =>
    setState((prev) => (prev === "off" ? "listening" : prev === "listening" ? "speech" : "off"));
  return (
    <div class="relative flex min-h-24 items-center justify-between gap-4 rounded-lg border border-border bg-muted/20 p-4">
      <div class="flex flex-col gap-1">
        <span class="text-sm font-medium text-foreground">Voice Activity Detection</span>
        <span class="text-xs text-muted-foreground">
          State: <code>{state()}</code> (press Alt+V or click the floating button)
        </span>
      </div>
      <FloatingVadButton
        state={state()}
        onToggle={next}
        respectSettings={false}
        class="static"
      />
    </div>
  );
}

export const previews: Record<string, Component> = {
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
  "divider": Divided,
  "h-stack": HStackPreview,
  "v-stack": VStackPreview,
  "grid": GridPreview,
  "table": ProvidersTable,
  "kbd": SendHint,
  "theme-switcher": Header,
  "markdown": Reply,
  "tool-call-pill": SearchCall,
  "attachment-strip": Attachments,
  "icon-button": CopyAction,
  label: EmailField,
  toast: SaveButton,
  "app-shell": ShellExample,
  "app-header": HeaderExample,
  "top-nav": TopNavExample,
  sidebar: SidebarPreview,
  "sidebar-nav": Navigation,
  "mobile-topbar": Topbar,
  "mobile-bottom-nav": BottomBarExample,
  "page-header": SettingsHeader,
  "chat-composer": Composer,
  "chat-message": Message,
  "chat-thread": Thread,
  "chat-session-list": Sessions,
  "chat-panel": DemoChatPanel,
  "chat-launcher": () => <SidebarExample launcher />,
  "chat-sidebar": () => <SidebarExample />,
  "chat-settings-panel": ChatSettingsPanelPreview,
  "chat-settings-provider": ChatSettingsProviderPreview,
  "ai-settings-panel": DemoAiSettings,
  "ai-capability-card": AiCapabilityCardPreview,
  "voice-settings-card": VoiceSettingsCardPreview,
  "floating-vad-button": FloatingVadButtonPreview,
  "cost-badge": CostBadgePreview,
  "fallback-ladder-editor": LadderEditorPreview,
  "model-picker": Picker,
  "model-manager": ModelManagerPreview,
  "provider-status-list": Providers,
  "usage-cost-panel": UsageCostPanelPreview,
  "code-block": CodeBlockPreview,
  "data-table": DataTablePreview,
  "sequence-card": SequenceCardPreview,
  "audio-player": AudioPlayerPreview,
  "image-viewer": ImageViewerPreview,
  "media-card": MediaCardPreview,
  "asset-grid": AssetGridPreview,
  "chat-activity-indicator": ChatActivityPreview,
  "system-status-strip": SystemStatusStripPreview,
  "hardware-card": HardwareCardPreview,
  "cpu-card": CpuCardPreview,
  "gpu-card": GpuCardPreview,
  "ram-card": RamCardPreview,
  "disk-card": DiskCardPreview,
  "metric-card": MetricCardPreview,
  "progress-bar": ProgressBarPreview,
  "bar-chart": BarChartPreview,
  "video-player": VideoPlayerPreview,
  "diff-view": DiffViewPreview,
  "compare-bar": CompareBarPreview,
  "eval-lab": DemoEvalLab,
  "pelen-api-provider": () => (
    <PelenApiProvider apiBase="/api">
      <ApiEndpoints />
    </PelenApiProvider>
  ),
  "pelen-ui-provider": PelenUiProviderPreview,
};
