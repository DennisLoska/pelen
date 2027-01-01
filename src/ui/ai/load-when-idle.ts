import { createEffect, onCleanup } from "solid-js";

/** Data that several blocks can share. */
interface Loadable {
  snapshot: () => unknown;
  loading: () => boolean;
  error: () => unknown;
  refresh: () => unknown;
}

/** Loads the data unless somebody else did, and again after its target changed. */
export function loadWhenIdle(data: Loadable): void {
  const idle = (): boolean => data.snapshot() === undefined && !data.loading() && !data.error();
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  createEffect(() => {
    if (!idle()) return;
    // Waits for an owner who loads the data in the same tick.
    queueMicrotask(() => {
      if (!disposed && idle()) void data.refresh();
    });
  });
}
