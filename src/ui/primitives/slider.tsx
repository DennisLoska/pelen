import { Slider as KobalteSlider, useSliderContext } from "@kobalte/core/slider";
import { For, Show, createEffect, createMemo, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

function SliderThumbSurface(props: JSX.HTMLAttributes<HTMLSpanElement>): JSX.Element {
  const [, rest] = splitProps(props, [
    "role",
    "tabIndex",
    "aria-valuemin",
    "aria-valuemax",
    "aria-valuenow",
    "aria-valuetext",
    "aria-orientation",
    "aria-label",
    "aria-labelledby",
    "aria-describedby",
  ]);
  return <span {...rest} />;
}

function SliderThumbInput(props: {
  index: number;
  ariaLabel?: string;
  disabled: boolean;
}): JSX.Element {
  const context = useSliderContext();
  return (
    <KobalteSlider.Input
      id={context.generateId(`input-${props.index}`)}
      tabIndex={props.disabled ? undefined : 0}
      aria-label={props.ariaLabel}
      aria-valuemin={context.minValue()}
      aria-valuemax={context.maxValue()}
      aria-valuenow={context.state.values()[props.index]}
      onFocus={() => context.state.setFocusedThumb(props.index)}
      onBlur={() => context.state.setFocusedThumb(undefined)}
    />
  );
}

function SliderTrack(props: {
  disabled: boolean;
  children: JSX.Element;
}): JSX.Element {
  const context = useSliderContext();
  return (
    <KobalteSlider.Track
      class="relative h-2 w-full rounded-full bg-secondary"
      onPointerUp={(event) => {
        if (props.disabled) {
          return;
        }
        const activeIndex = context.state.focusedThumb() ?? 0;
        const input =
          context.thumbs()[activeIndex]?.ref()?.querySelector("input") ??
          event.currentTarget.querySelectorAll("input")[activeIndex];
        input?.focus();
      }}
    >
      {props.children}
    </KobalteSlider.Track>
  );
}

/** Props for {@link Slider}. */
export interface SliderProps {
  /** Controlled numeric thumb values. */
  value?: number[];
  /** Initial thumb values in uncontrolled mode. */
  defaultValue?: number[];
  /** Called with the updated thumb values when the slider changes. */
  onChange?: (value: number[]) => void;
  /** Minimum allowed slider value. @default 0 */
  min?: number;
  /** Maximum allowed slider value. @default 100 */
  max?: number;
  /** Step increment between selectable values. @default 1 */
  step?: number;
  /** Disables slider interaction when `true`. @default false */
  disabled?: boolean;
  /** Optional visible label rendered above the slider track. */
  label?: string;
  /** Displays the formatted current value alongside the label when `true`. @default false */
  showValue?: boolean;
  /** Formats the current thumb values for the value label. */
  formatValue?: (values: number[]) => string;
  /** Optional DOM identifier forwarded to the slider root element. */
  id?: string;
  /** Form field name applied to the underlying range inputs. */
  name?: string;
  /** Test identifier forwarded to the slider root element. */
  "data-testid"?: string;
  /** Accessible `aria-label` applied when no visible `label` is provided. */
  "aria-label"?: string;
  /** Additional classes merged onto the slider root container. */
  class?: string;
}

/**
 * Accessible single- or multi-thumb range slider backed by `@kobalte/core/slider`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Slider } from "@pelen/kit/ui";
 *
 * export function TemperatureSlider() {
 *   const [temperature, setTemperature] = createSignal([40]);
 *   return (
 *     <Slider
 *       label="Temperature"
 *       min={0}
 *       max={100}
 *       step={5}
 *       value={temperature()}
 *       onChange={setTemperature}
 *       showValue
 *     />
 *   );
 * }
 * ```
 */
export function Slider(props: SliderProps): JSX.Element {
  const thumbCount = createMemo(() =>
    Math.max(1, (props.value ?? props.defaultValue)?.length ?? 1),
  );
  const thumbIndices = createMemo(() =>
    Array.from({ length: thumbCount() }, (_, index) => index),
  );

  const thumbAriaLabel = (index: number): string | undefined => {
    if (props.label || !props["aria-label"]) {
      return undefined;
    }
    return thumbCount() > 1 ? `${props["aria-label"]} ${index + 1}` : props["aria-label"];
  };

  return (
    <KobalteSlider
      value={props.value}
      defaultValue={props.defaultValue}
      onChange={props.onChange}
      minValue={props.min ?? 0}
      maxValue={props.max ?? 100}
      step={props.step ?? 1}
      disabled={props.disabled ?? false}
      id={props.id}
      name={props.name}
      data-testid={props["data-testid"]}
      getValueLabel={(params) =>
        props.formatValue ? props.formatValue(params.values) : params.values.join(" - ")
      }
      class={cn("relative flex w-full select-none flex-col gap-2 touch-none", props.class)}
    >
      <Show when={props.label || props.showValue}>
        <div class="flex items-center justify-between gap-2">
          <Show when={props.label}>
            <KobalteSlider.Label class="text-sm font-medium leading-none text-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50">
              {props.label}
            </KobalteSlider.Label>
          </Show>
          <Show when={props.showValue}>
            <KobalteSlider.ValueLabel class="text-xs tabular-nums text-muted-foreground data-[disabled]:opacity-50" />
          </Show>
        </div>
      </Show>
      <SliderTrack disabled={Boolean(props.disabled)}>
        <KobalteSlider.Fill class="absolute h-full rounded-full bg-primary" />
        <For each={thumbIndices()}>
          {(index) => (
            <KobalteSlider.Thumb
              as={SliderThumbSurface}
              onPointerUp={(event) => {
                if (!props.disabled) {
                  event.currentTarget.querySelector("input")?.focus();
                }
              }}
              class="block -top-1.5 size-5 rounded-full border-2 border-primary bg-background shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
            >
              <SliderThumbInput
                index={index}
                ariaLabel={thumbAriaLabel(index)}
                disabled={Boolean(props.disabled)}
              />
            </KobalteSlider.Thumb>
          )}
        </For>
      </SliderTrack>
    </KobalteSlider>
  );
}

/** Props for {@link RangeInput}. */
export interface RangeInputProps extends Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Marks the control invalid (`aria-invalid="true"`) and applies error styling. @default false */
  invalid?: boolean;
  /** Additional classes merged onto the `<input>` element. */
  class?: string;
  /** Test identifier forwarded to the `<input>` element. */
  "data-testid"?: string;
}

/**
 * Lightweight token-styled native range input (`<input type="range">`).
 *
 * Applies `min`, `max`, and `step` before `value` so browsers never clamp
 * reactive values against stale default bounds.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { RangeInput } from "@pelen/kit/ui";
 *
 * export function ContextSlider() {
 *   const [tokens, setTokens] = createSignal(350);
 *   return (
 *     <RangeInput
 *       aria-label="Context length"
 *       min={0}
 *       max={500}
 *       step={10}
 *       value={tokens()}
 *       onInput={(e) => setTokens(Number(e.currentTarget.value))}
 *     />
 *   );
 * }
 * ```
 */
export function RangeInput(props: RangeInputProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    "invalid",
    "class",
    "aria-invalid",
    "min",
    "max",
    "step",
    "value",
    "ref",
  ]);
  let inputEl: HTMLInputElement | undefined;

  createEffect(() => {
    const el = inputEl;
    if (!el) return;

    if (local.min !== undefined) {
      el.min = String(local.min);
    } else {
      el.removeAttribute("min");
    }

    if (local.max !== undefined) {
      el.max = String(local.max);
    } else {
      el.removeAttribute("max");
    }

    if (local.step !== undefined) {
      el.step = String(local.step);
    } else {
      el.removeAttribute("step");
    }

    if (local.value !== undefined) {
      el.value = String(local.value);
    }
  });

  return (
    <input
      {...rest}
      ref={(el) => {
        inputEl = el;
        if (typeof local.ref === "function") {
          local.ref(el);
        }
      }}
      type="range"
      class={cn(
        "h-1.5 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:accent-destructive",
        local.class,
      )}
      aria-invalid={local.invalid ? "true" : local["aria-invalid"]}
    />
  );
}
