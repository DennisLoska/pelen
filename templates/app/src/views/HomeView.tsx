import type { JSX } from "solid-js";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  IconArrowRight,
  IconMessage,
  IconSliders,
  IconSparkles,
  PageHeader,
} from "@pelen/kit/ui";
import { navigate } from "../lib/router.ts";

export interface HomeViewProps {
  onOpenChat: () => void;
}

export function HomeView(props: HomeViewProps): JSX.Element {
  return (
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
      <PageHeader
        title="Hello World"
        description="A minimalistic starter application built with @pelen/kit."
      />

      <Card>
        <CardHeader>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Welcome to __APP_NAME__</CardTitle>
            <Badge variant="secondary">Starter App</Badge>
          </div>
          <CardDescription>
            Your full-stack SolidJS + Hono app is running with streaming chat, attachments, themes, and AI routing settings.
          </CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4">
          <div class="flex flex-wrap items-center gap-2">
            <Button onClick={() => navigate("/chat")}>
              <IconMessage size={16} />
              <span>Open Chat</span>
            </Button>
            <Button variant="outline" onClick={props.onOpenChat}>
              <IconSparkles size={16} />
              <span>Quick Chat Drawer</span>
            </Button>
            <Button variant="outline" onClick={() => navigate("/settings")}>
              <IconSliders size={16} />
              <span>AI Settings</span>
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            Edit <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">src/views/HomeView.tsx</code> and{" "}
            <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">server/app.ts</code> to start building.
          </p>
        </CardContent>
      </Card>

      <div class="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <div class="flex items-center gap-2">
              <IconMessage size={16} class="text-primary" />
              <CardTitle>Streaming Chat</CardTitle>
            </div>
            <CardDescription>
              Full-height chat with collapsible session history, file uploads, and a floating drawer on other pages.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="ghost" size="sm" class="-ml-3" onClick={() => navigate("/chat")}>
              <span>Go to Chat</span>
              <IconArrowRight size={14} />
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div class="flex items-center gap-2">
              <IconSliders size={16} class="text-primary" />
              <CardTitle>AI Settings</CardTitle>
            </div>
            <CardDescription>
              Inspect the active model, reorder the provider fallback ladder, and check live provider readiness.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="ghost" size="sm" class="-ml-3" onClick={() => navigate("/settings")}>
              <span>Go to Settings</span>
              <IconArrowRight size={14} />
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
