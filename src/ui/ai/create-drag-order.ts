import { createEffect, createSignal, onCleanup, type Accessor, type JSX } from "solid-js";

interface DragState {
  readonly id: string;
  readonly startIndex: number;
  readonly targetIndex: number;
  readonly startY: number;
  readonly deltaY: number;
  /** Becomes `true` after the pointer moved far enough. */
  readonly active: boolean;
  /** Distance to the final position while the released row moves there. */
  readonly settleY?: number;
  readonly rows: readonly { readonly height: number; readonly middle: number }[];
  readonly gap: number;
}

/** Options for {@link createDragOrder}. */
export interface DragOrderOptions {
  /** IDs of the rows in display order. */
  ids: Accessor<readonly string[]>;
  /** Whether rows can be dragged right now. */
  enabled: Accessor<boolean>;
  /** Moves a row to a new index after it was dropped. */
  onMove: (id: string, index: number) => void;
}

/** Reorders the rows of a vertical list with a pointer. */
export interface DragOrder {
  /** Registers a row element. */
  row(id: string, element: HTMLElement): void;
  /** Starts a drag from the handle of a row. */
  start(id: string, event: PointerEvent & { currentTarget: HTMLElement }): void;
  /** Style that moves a row during a drag. */
  style(id: string, index: number): JSX.CSSProperties | undefined;
  /** Index that a row would have if the dragged row were dropped now. */
  position(id: string, index: number): number;
  /** ID of the row that follows the pointer or moves to its final position. */
  dragged: Accessor<string | undefined>;
  /** Applies a row that is still moving to its final position, and cancels any other drag. */
  flush(): void;
}

const ACTIVATION_PX = 4;
const SIBLING_TRANSITION = "transform 180ms cubic-bezier(0.2, 0, 0, 1)";
const SETTLE_TRANSITION = "transform 160ms cubic-bezier(0.2, 0, 0, 1)";
const SETTLE_FALLBACK_MS = 180;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Creates a {@link DragOrder}. Keyboard users need another way to move rows. */
export function createDragOrder(options: DragOrderOptions): DragOrder {
  const [drag, setDrag] = createSignal<DragState>();
  const elements = new Map<string, HTMLElement>();
  let detach: (() => void) | undefined;
  let settling: (() => void) | undefined;

  const stop = (): void => {
    detach?.();
    detach = undefined;
    settling?.();
    settling = undefined;
  };
  const cancel = (): void => {
    stop();
    setDrag(undefined);
  };
  const commit = (): void => {
    const current = drag();
    stop();
    setDrag(undefined);
    if (current && current.targetIndex !== current.startIndex) options.onMove(current.id, current.targetIndex);
  };
  /** How far the dragged row ends up from where it started. */
  const settleDistance = ({ startIndex, targetIndex, rows, gap }: DragState): number => {
    const span = (from: number, to: number): number =>
      rows.slice(from, to).reduce((sum, row) => sum + row.height + gap, 0);
    return targetIndex > startIndex ? span(startIndex + 1, targetIndex + 1) : -span(targetIndex, startIndex);
  };

  const settle = (current: DragState): void => {
    const settleY = settleDistance(current);
    if (prefersReducedMotion() || Math.abs(current.deltaY - settleY) < 1) {
      commit();
      return;
    }
    setDrag({ ...current, settleY });
    const element = elements.get(current.id);
    const onEnd = (event: TransitionEvent): void => {
      if (event.target === element && event.propertyName === "transform") commit();
    };
    element?.addEventListener("transitionend", onEnd);
    const timer = setTimeout(commit, SETTLE_FALLBACK_MS);
    settling = () => {
      clearTimeout(timer);
      element?.removeEventListener("transitionend", onEnd);
    };
  };

  const start: DragOrder["start"] = (id, event) => {
    if (!options.enabled() || drag() !== undefined || event.button !== 0 || event.isPrimary === false) return;
    const ids = options.ids();
    const rects = ids.map((key) => elements.get(key)?.getBoundingClientRect());
    if (rects.length < 2 || rects.some((rect) => !rect || rect.height === 0)) return;
    const measured = rects as DOMRect[];
    const { pointerId, currentTarget: handle } = event;
    const startIndex = ids.indexOf(id);
    try {
      handle.setPointerCapture?.(pointerId);
    } catch {
      // Synthetic events have no active pointer. Window listeners follow it anyway.
    }
    setDrag({
      id,
      startIndex,
      targetIndex: startIndex,
      startY: event.clientY,
      deltaY: 0,
      active: false,
      rows: measured.map(({ top, height }) => ({ height, middle: top + height / 2 })),
      gap: Math.max(0, measured[1]!.top - measured[0]!.bottom),
    });

    const own = (handler: (event: PointerEvent, current: DragState) => void) => (next: Event): void => {
      const current = drag();
      if (current && (next as PointerEvent).pointerId === pointerId) handler(next as PointerEvent, current);
    };
    const onMove = own((next, current) => {
      if (next.pointerType === "mouse" && (next.buttons & 1) === 0) return cancel();
      const deltaY = next.clientY - current.startY;
      if (!current.active && Math.abs(deltaY) < ACTIVATION_PX) return;
      next.preventDefault();
      const middle = current.rows[startIndex]!.middle + deltaY;
      const targetIndex = current.rows.filter((row, index) => index !== startIndex && middle > row.middle).length;
      setDrag({ ...current, active: true, deltaY, targetIndex });
    });
    const onUp = own((_next, current) => {
      stop();
      if (current.active) settle(current);
      else setDrag(undefined);
    });
    const onKeyDown = (next: KeyboardEvent): void => {
      if (next.key !== "Escape") return;
      next.preventDefault();
      next.stopPropagation();
      cancel();
    };
    const onCancel = own(cancel);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKeyDown, true);
    handle.addEventListener("lostpointercapture", onCancel);
    detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKeyDown, true);
      handle.removeEventListener("lostpointercapture", onCancel);
      try {
        if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // The capture was already released.
      }
    };
  };

  createEffect(() => {
    if (!options.enabled() && drag() !== undefined) cancel();
  });
  onCleanup(stop);

  const position: DragOrder["position"] = (id, index) => {
    const current = drag();
    if (!current?.active) return index;
    const { startIndex, targetIndex } = current;
    if (current.id === id) return targetIndex;
    if (index > startIndex && index <= targetIndex) return index - 1;
    return index < startIndex && index >= targetIndex ? index + 1 : index;
  };

  return {
    position,
    row: (id, element) => {
      elements.set(id, element);
      onCleanup(() => {
        if (elements.get(id) === element) elements.delete(id);
      });
    },
    start,
    style(id, index) {
      const current = drag();
      if (!current?.active) return undefined;
      const { startIndex, rows, gap } = current;
      const reduced = prefersReducedMotion();
      if (current.id === id) {
        return current.settleY === undefined
          ? { transform: `translate3d(0, ${current.deltaY}px, 0)`, transition: "none" }
          : { transform: `translate3d(0, ${current.settleY}px, 0)`, transition: reduced ? "none" : SETTLE_TRANSITION };
      }
      const span = (rows[startIndex]?.height ?? 0) + gap;
      const shift = (position(id, index) - index) * span;
      return { transform: `translate3d(0, ${shift}px, 0)`, transition: reduced ? "none" : SIBLING_TRANSITION };
    },
    dragged: () => {
      const current = drag();
      return current?.active ? current.id : undefined;
    },
    flush: () => {
      if (drag()?.settleY !== undefined) commit();
      else cancel();
    },
  };
}
