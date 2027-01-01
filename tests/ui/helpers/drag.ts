import { vi } from "vitest";

/** Gives stacked rows a layout, which jsdom does not compute. */
export function mockRowRects(items: readonly HTMLElement[], heights: number | readonly number[] = 52, gap = 8): void {
  let cursor = 0;
  items.forEach((item, index) => {
    const height = typeof heights === "number" ? heights : (heights[index] ?? 52);
    const rect = new DOMRect(0, cursor, 640, height);
    cursor += height + gap;
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue(rect);
  });
}

/** Primary pointer event of a mouse, with the button held unless it is a `pointerup`. */
export function pointerEvent(
  type: string,
  init: { clientY: number; buttons?: number; pointerType?: string },
): Event {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 20,
    clientY: init.clientY,
    buttons: init.buttons ?? (type === "pointerup" ? 0 : 1),
  });
  for (const [key, value] of Object.entries({ pointerId: 1, isPrimary: true, pointerType: init.pointerType ?? "mouse" })) {
    Object.defineProperty(event, key, { value });
  }
  return event;
}
