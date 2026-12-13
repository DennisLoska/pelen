import { useParams } from "@solidjs/router";
import { Show } from "solid-js";
import { apiRoutePages, loadApiMarkdown } from "../registry/api";
import { ApiMarkdownPage } from "./api-markdown-page";
import { NotFound } from "./not-found";

export function ApiPage() {
  const params = useParams<{ slug: string }>();
  const page = () => apiRoutePages.find((candidate) => candidate.slug === params.slug);
  return (
    <Show when={page()} fallback={<NotFound />}>
      {(current) => (
        <ApiMarkdownPage
          slug={current().slug}
          docPath={`docs/api/${current().slug}.md`}
          eyebrow={`API reference · ${current().specifier}`}
          load={loadApiMarkdown}
        />
      )}
    </Show>
  );
}
