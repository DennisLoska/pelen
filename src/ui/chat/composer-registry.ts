import { createSignal } from "solid-js";

const [composers, setComposers] = createSignal<readonly HTMLElement[]>([]);

/** Mounted {@link ChatComposer} roots, which floating controls must not cover. */
export { composers };

/** Lists a composer root until the returned cleanup runs. */
export function registerComposer(element: HTMLElement): () => void {
  setComposers((list) => [...list, element]);
  return () => {
    setComposers((list) => list.filter((entry) => entry !== element));
  };
}
