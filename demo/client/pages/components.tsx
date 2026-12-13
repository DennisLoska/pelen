import {
  Alert, AlertDescription, AlertTitle, AiSettingsPanel, Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle,
  ChatPanel, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  EmptyState, Field, IconButton, IconPlus, Input, Kbd, Label, PageHeader, Popover, PopoverContent, PopoverTrigger,
  Select, Separator, Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger, Skeleton, Spinner, Switch,
  Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow, Tabs, TabsContent, TabsList, TabsTrigger,
  Textarea, Tooltip, TooltipContent, TooltipTrigger, toast, buttonVariants,
} from "@pelen/kit/ui";
import { createSignal, type ParentProps } from "solid-js";
import { useDemoChat } from "../chat-context.js";
import { aiSettingsClient } from "../trpc.js";

function Sample(props: ParentProps<{ title: string; description?: string }>) {
  return <Card><CardHeader><CardTitle>{props.title}</CardTitle><CardDescription>{props.description}</CardDescription></CardHeader><CardContent class="space-y-4">{props.children}</CardContent></Card>;
}

function Primitives() {
  return (
    <div class="grid gap-4 lg:grid-cols-2">
      <Sample title="Actions and feedback">
        <div class="flex flex-wrap items-center gap-2">
          <Button onClick={() => toast({ title: "Saved!", variant: "success" })}>Primary</Button>
          <Button variant="secondary" onClick={() => toast({ title: "Secondary action" })}>Secondary</Button>
          <Button variant="outline">Outline</Button><Button variant="ghost">Ghost</Button>
          <IconButton label="Add item" onClick={() => toast({ title: "Added" })}><IconPlus /></IconButton>
        </div>
        <Separator />
        <div class="flex flex-wrap gap-2"><Badge>Default</Badge><Badge variant="success">Success</Badge><Badge variant="warning">Warning</Badge><Badge variant="destructive">Error</Badge></div>
        <Alert variant="info"><AlertTitle>Heads up</AlertTitle><AlertDescription>Every component follows the active theme.</AlertDescription></Alert>
        <div class="flex items-center gap-3"><Spinner /><Skeleton class="h-5 w-28" /><Kbd>Enter</Kbd></div>
      </Sample>
      <Sample title="Form controls">
        <Field label="Workspace name" description="Give this workspace a descriptive name.">{field => <Input id={field.id} aria-describedby={field.describedBy} placeholder="My workspace" />}</Field>
        <Label for="notes">Notes</Label><Textarea id="notes" placeholder="Type a note…" />
        <Select label="Priority" defaultValue="normal" options={[{ value: "normal", label: "Normal" }, { value: "high", label: "High" }]} />
        <Checkbox label="Enable updates" defaultChecked /><Switch label="Notifications" defaultChecked />
      </Sample>
      <Card>
        <CardHeader><CardTitle>Table</CardTitle><CardDescription>Accessible tabular data</CardDescription></CardHeader>
        <CardContent><Table><TableCaption>Example tasks</TableCaption><TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody><TableRow><TableCell>Compose UI</TableCell><TableCell><Badge variant="success">Ready</Badge></TableCell></TableRow></TableBody></Table></CardContent>
        <CardFooter><Button variant="outline" onClick={() => toast({ title: "Refreshed" })}>Refresh</Button></CardFooter>
      </Card>
      <Sample title="Empty state"><EmptyState icon={<IconPlus />} title="No projects yet" description="Create your first project." action={<Button onClick={() => toast({ title: "New project requested" })}>Create project</Button>} /></Sample>
    </div>
  );
}

function Overlays() {
  const [dialog, setDialog] = createSignal(false);
  return (
    <Sample title="Overlays" description="Test focus, Escape, keyboard navigation and toast notifications.">
      <div class="flex flex-wrap gap-3">
        <Dialog open={dialog()} onOpenChange={setDialog}>
          <DialogTrigger class={buttonVariants({ variant: "outline" })}>Dialog</DialogTrigger>
          <DialogContent><DialogHeader><DialogTitle>Confirm action</DialogTitle><DialogDescription>This is a local reference dialog.</DialogDescription></DialogHeader><DialogFooter><Button onClick={() => { setDialog(false); toast({ title: "Confirmed", variant: "success" }); }}>Confirm</Button></DialogFooter></DialogContent>
        </Dialog>
        <Sheet><SheetTrigger class={buttonVariants({ variant: "outline" })}>Sheet</SheetTrigger><SheetContent><SheetTitle>Details</SheetTitle><p class="text-muted-foreground">An accessible drawer.</p><SheetClose class={buttonVariants({ variant: "outline" })}>Close</SheetClose></SheetContent></Sheet>
        <DropdownMenu><DropdownMenuTrigger class={buttonVariants({ variant: "outline" })}>Menu</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuLabel>Actions</DropdownMenuLabel><DropdownMenuItem onSelect={() => toast({ title: "Copied" })}>Copy</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => toast({ title: "Archived" })}>Archive</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
        <Popover><PopoverTrigger class={buttonVariants({ variant: "outline" })}>Popover</PopoverTrigger><PopoverContent aria-label="Quick details">Contextual information</PopoverContent></Popover>
        <Tooltip><TooltipTrigger class={buttonVariants({ variant: "outline" })}>Hover or focus</TooltipTrigger><TooltipContent>Accessible hint</TooltipContent></Tooltip>
        <Button onClick={() => toast({ title: "Demo toast", description: "A temporary notification.", variant: "info" })}>Toast</Button>
      </div>
    </Sample>
  );
}

export function Components() {
  const context = useDemoChat();
  return (
    <div class="space-y-5">
      <PageHeader title="Components" description="Try the same public components used by the other demo routes." />
      <Tabs defaultValue="primitives">
        <TabsList><TabsTrigger value="primitives">Primitives</TabsTrigger><TabsTrigger value="overlays">Overlays</TabsTrigger><TabsTrigger value="chat">Chat</TabsTrigger><TabsTrigger value="ai">AI</TabsTrigger></TabsList>
        <TabsContent value="primitives"><Primitives /></TabsContent>
        <TabsContent value="overlays"><Overlays /></TabsContent>
        <TabsContent value="chat"><ChatPanel class="h-[32rem]" variant="panel" title="Shared assistant" chat={context.chat} composer={context.composer} onSend={context.onPanelSend} suggestions={["Explore chat components"]} /></TabsContent>
        <TabsContent value="ai"><AiSettingsPanel client={aiSettingsClient} /></TabsContent>
      </Tabs>
    </div>
  );
}
