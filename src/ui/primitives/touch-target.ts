/** Mobile touch target mode shared by interactive primitives. */
export type TouchTarget = "auto" | "compact";

const TOUCH_HEIGHT = "max-md:min-h-11";
const TOUCH_SQUARE = "max-md:min-h-11 max-md:min-w-11";

/** Returns the classes that keep a control at least 44px below the `md` breakpoint. */
export function touchTargetClass(
  mode: TouchTarget | undefined,
  shape: "row" | "square" = "row",
): string | undefined {
  if (mode === "compact") return undefined;
  return shape === "square" ? TOUCH_SQUARE : TOUCH_HEIGHT;
}

/** Stretches Kobalte's visually hidden input over its row. `!` beats Kobalte's inline styles. */
export const OVERLAY_INPUT_CLASS =
  "absolute! inset-0! z-10 m-0! size-full! cursor-pointer opacity-0 [clip:auto]! [clip-path:none]! disabled:cursor-not-allowed";

/**
 * Visible label beside an overlay input. Links and buttons sit above the overlay.
 * A disabled label is raised as a whole because its opacity creates a stacking context.
 */
export const OVERLAY_LABEL_CLASS =
  "min-w-0 cursor-pointer select-none text-sm font-medium text-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 peer-disabled:relative peer-disabled:z-20 peer-disabled:cursor-not-allowed peer-disabled:opacity-50 [&_:is(a,button)]:relative [&_:is(a,button)]:z-20";

/** Whether a form control is disabled by itself or by a fieldset, honoring the first-legend exemption. */
export function isNativelyDisabled(element: Element | null | undefined): boolean {
  if (!element || !("disabled" in element)) return false;
  if (element.disabled === true) return true;
  let fieldset = element.closest("fieldset[disabled]");
  while (fieldset) {
    const legend = fieldset.querySelector(":scope > legend");
    if (!legend?.contains(element)) return true;
    fieldset = fieldset.parentElement?.closest("fieldset[disabled]") ?? null;
  }
  return false;
}
