import { useParams } from "@solidjs/router";
import { Show } from "solid-js";
import { apiRoutePages, loadApiMarkdown } from "../registry/api";
import { ApiMarkdownPage } from "./api-markdown-page";
import { NotFound } from "./not-found";

const GUIDE_LINKS: Record<string, { href: string; label: string }> = {
  ai: { href: "/ai", label: "AI router guide" },
  "ai-fs": { href: "/ai", label: "AI router guide" },
  themes: { href: "/themes", label: "Themes guide" },
  server: { href: "/server", label: "Server guide" },
  chat: { href: "/chat", label: "Chat guide" },
  "chat-server": { href: "/chat", label: "Chat guide" },
  "chat-fs": { href: "/chat", label: "Chat guide" },
  system: { href: "/system", label: "System guide" },
  "system-server": { href: "/system", label: "System guide" },
  "system-native": { href: "/system", label: "System guide" },
  eval: { href: "/eval", label: "Eval guide" },
  "eval-server": { href: "/eval", label: "Eval guide" },
  "eval-fs": { href: "/eval", label: "Eval guide" },
  media: { href: "/media", label: "Media metadata guide" },
  rpc: { href: "/rpc", label: "RPC guide" },
  "rpc-server": { href: "/rpc", label: "RPC guide" },
  ui: { href: "/components", label: "Components" },
  skills: { href: "/skills", label: "Skills guide" },
  testing: { href: "/testing", label: "Testing guide" },
};

export function ApiPage() {
  const params = useParams<{ slug: string }>();
  const page = () => apiRoutePages.find((candidate) => candidate.slug === params.slug);
  return (
    <Show when={page()} fallback={<NotFound />}>
      {(current) => {
        const guide = () => GUIDE_LINKS[current().slug];
        return (
          <ApiMarkdownPage
            slug={current().slug}
            docPath={`docs/api/${current().slug}.md`}
            eyebrow={`API reference · ${current().specifier}`}
            guideHref={guide()?.href}
            guideLabel={guide()?.label}
            showBackLink
            load={loadApiMarkdown}
          />
        );
      }}
    </Show>
  );
}
