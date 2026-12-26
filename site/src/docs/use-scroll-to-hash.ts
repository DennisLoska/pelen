import { useLocation } from "@solidjs/router";
import { createEffect, on, type Accessor } from "solid-js";

/** Scrolls to `location.hash` after lazily loaded content renders. No-ops outside a Router. */
export function useScrollToHash(content: Accessor<unknown>): void {
  let location: ReturnType<typeof useLocation>;
  try {
    location = useLocation();
  } catch {
    return;
  }
  createEffect(
    on([content, () => location.hash], ([value, hash]) => {
      if (!value || !hash) return;
      requestAnimationFrame(() =>
        document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" }),
      );
    }),
  );
}
