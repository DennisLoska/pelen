import { useLocation } from "@solidjs/router";
import { createEffect, on, type Accessor } from "solid-js";

/** Scrolls to `location.hash` after lazily loaded content renders. */
export function useScrollToHash(content: Accessor<unknown>): void {
  const location = useLocation();
  createEffect(
    on([content, () => location.hash], ([value, hash]) => {
      if (!value || !hash) return;
      requestAnimationFrame(() =>
        document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" }),
      );
    }),
  );
}
