import { A } from "@solidjs/router";
import { buttonVariants, EmptyState } from "@pelen/kit/ui";
export function NotFound() {
  return <EmptyState class="min-h-80" title="Page not found" description="There is no documentation page at this address." action={<A href="/" class={buttonVariants()}>Back to overview</A>} />;
}
