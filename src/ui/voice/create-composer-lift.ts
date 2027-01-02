import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js";
import { composers } from "../chat/composer-registry.js";

const GAP_PX = 8;
const EVENTS = ["resize", "scroll", "transitionend", "animationend"] as const;

/**
 * Extra bottom offset (px) that keeps a fixed, bottom-anchored element above every mounted chat composer it
 * would otherwise cover. `element` reads the element, which must publish the current lift in its layout.
 */
export function createComposerLift(element: Accessor<HTMLElement | undefined>): Accessor<number> {
  const [lift, setLift] = createSignal(0);

  createEffect(() => {
    const target = element();
    const list = composers();
    if (!target || list.length === 0) {
      setLift(0);
      return;
    }

    const measure = (): void => {
      const rect = target.getBoundingClientRect();
      const resting = window.innerHeight - rect.bottom - Number(target.dataset.vadLift ?? 0);
      let next = 0;
      // Lowest composer first, so lifting over one can push the element over the one above it.
      const boxes = list
        .map((composer) => composer.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.height > 0 && box.left < rect.right && box.right > rect.left)
        .sort((a, b) => b.top - a.top);
      for (const box of boxes) {
        const bottom = window.innerHeight - resting - next;
        if (box.top < bottom && box.bottom > bottom - rect.height) {
          next = Math.round(window.innerHeight - box.top + GAP_PX - resting);
        }
      }
      setLift(next);
    };

    let frame: number | undefined;
    const schedule = (): void => {
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        measure();
      });
    };
    schedule();

    for (const name of EVENTS) window.addEventListener(name, schedule, true);
    const resizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    for (const node of [document.body, ...list]) resizes?.observe(node);
    // Sidebar and chat insets are inline styles on the root element.
    const insets = new MutationObserver(schedule);
    insets.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

    onCleanup(() => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      for (const name of EVENTS) window.removeEventListener(name, schedule, true);
      resizes?.disconnect();
      insets.disconnect();
    });
  });

  return lift;
}
