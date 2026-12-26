import { Select as KobalteSelect } from "@kobalte/core/select";
import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCheck, IconChevronDown } from "../icons.js";
import { isNativelyDisabled, touchTargetClass } from "./touch-target.js";

/** Single selectable option rendered by {@link Select}. */
export interface SelectOption {
  /** Stable option value emitted to `onChange`. */
  value: string;
  /** Human-readable option label shown in the trigger and listbox. */
  label: string;
  /** Optional secondary description rendered below the option label. */
  description?: string;
  /** Optional leading icon rendered beside the option label. */
  icon?: JSX.Element;
  /** Prevents selecting this option when `true`. @default false */
  disabled?: boolean;
}

/** Props for {@link Select}. */
export interface SelectProps {
  /** Available options to display in the dropdown listbox. */
  options: SelectOption[];
  /** Controlled selected option value. */
  value?: string;
  /** Initial selected option value in uncontrolled mode. */
  defaultValue?: string;
  /** Called with the newly selected option's `value`. */
  onChange?: (value: string) => void;
  /** Controlled open state of the dropdown listbox. */
  open?: boolean;
  /** Initial open state of the dropdown listbox in uncontrolled mode. @default false */
  defaultOpen?: boolean;
  /** Called when the dropdown listbox opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /**
   * Whether to emit `onChange` when the user re-picks the already selected option.
   * @default false
   * @remarks Re-picking the selected option always closes the listbox, and replacing `options` never fires `onChange`.
   */
  allowDuplicateSelectionEvents?: boolean;
  /**
   * Formats a selected `value` that does not match any entry in `options`.
   * Defaults to `` `${value} (unavailable)` ``.
   * @remarks When `options` is empty and `placeholder` is set, the placeholder is shown instead.
   */
  formatUnknownValue?: (value: string) => string;
  /**
   * Trigger size preset.
   * @default "md"
   * @remarks Defaults to `"sm"` when `variant` is `"pill"`.
   */
  size?: "xs" | "sm" | "md";
  /** Visual style variant for the trigger button. @default "default" */
  variant?: "default" | "pill";
  /** Mobile hit area: `"auto"` is at least 44px tall below `md`, `"compact"` keeps the desktop height. @default "auto" */
  touchTarget?: "auto" | "compact";
  /** Optional accessible label rendered above the trigger. */
  label?: string;
  /** Additional classes merged onto the visible label element. */
  labelClass?: string;
  /** Accessible `aria-label` applied to the trigger when no visible `label` is provided. */
  ariaLabel?: string;
  /** Native `aria-label` applied to the trigger when no visible `label` is provided. */
  "aria-label"?: string;
  /** Space-separated element IDs describing the select, forwarded to the trigger button. */
  "aria-describedby"?: string;
  /** Accessible disabled state forwarded to the trigger button without blocking focus. */
  "aria-disabled"?: boolean | "true" | "false";
  /** Placeholder text shown when no option is selected. */
  placeholder?: string;
  /** Disables opening and changing the select when `true`. @default false */
  disabled?: boolean;
  /** Additional classes merged onto the root wrapper. */
  class?: string;
  /** Form field name forwarded to the hidden native select. */
  name?: string;
  /** Native `id` attribute forwarded to the trigger button. */
  id?: string;
  /** Native tooltip text forwarded to the trigger button. */
  title?: string;
  /** Test identifier forwarded to the trigger button. */
  "data-testid"?: string;
  /** Ref forwarded to the trigger `<button>` element. */
  ref?: HTMLButtonElement | ((element: HTMLButtonElement) => void);
}

const TRIGGER_SIZES = {
  xs: "h-7 px-1.5 py-0 text-[11px]",
  sm: "h-8 px-2 py-1 text-xs",
  md: "h-9 px-3 py-1 text-sm",
} as const;

const TRIGGER_PILL =
  "rounded-full border-border bg-muted px-3 py-0 text-xs font-medium shadow-none hover:bg-accent hover:text-accent-foreground";

function isolateFormEvents(container: HTMLDivElement): void {
  const stop = (event: Event): void => {
    event.stopPropagation();
  };
  container.addEventListener("input", stop);
  container.addEventListener("change", stop);
  onCleanup(() => {
    container.removeEventListener("input", stop);
    container.removeEventListener("change", stop);
  });
}

/**
 * Accessible single-value dropdown select backed by `@kobalte/core/select`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Select } from "@pelen/kit/ui";
 *
 * export function ProviderSelect() {
 *   const [provider, setProvider] = createSignal("anthropic");
 *   return (
 *     <Select
 *       label="Provider"
 *       value={provider()}
 *       onChange={setProvider}
 *       options={[
 *         { value: "anthropic", label: "Anthropic" },
 *         { value: "openai", label: "OpenAI" },
 *         { value: "opencode-go", label: "OpenCode Go", description: "Subscription models" },
 *       ]}
 *     />
 *   );
 * }
 * ```
 */
export function Select(props: SelectProps): JSX.Element {
  const ui = usePelenUi();
  const [triggerElement, setTriggerElement] = createSignal<HTMLButtonElement>();
  const [hiddenSelectElement, setHiddenSelectElement] = createSignal<HTMLSelectElement>();
  let initialized = false;
  let rebuildToken = 0;
  let rebuilding = false;
  let resettingForm = false;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  const options = createMemo(() => {
    const next = props.options;
    if (initialized) {
      rebuilding = true;
      const token = ++rebuildToken;
      queueMicrotask(() => {
        if (rebuildToken === token) rebuilding = false;
      });
    } else {
      initialized = true;
    }
    return next;
  });

  createEffect(
    on(
      options,
      () => {
        const token = rebuildToken;
        // Clear rebuilding in a nested effect so it always runs after Kobalte's options effect
        // finishes, regardless of Solid's observer swap-with-last reordering.
        createEffect(() => {
          if (rebuildToken === token) rebuilding = false;
        });
      },
      { defer: true },
    ),
  );

  // Kobalte's HiddenSelect renders <For each={[...collection.getKeys()]}> and captures
  // `collection.getItem(key)` once per key, so changing an option's label while keeping its
  // value leaves the hidden native <option> text stale (for example on live locale switches).
  createEffect(() => {
    const selectEl = hiddenSelectElement();
    const currentOptions = options();
    if (!selectEl) return;
    const labelsByValue = new Map<string, string>();
    for (const option of currentOptions) {
      labelsByValue.set(option.value, option.label);
    }
    createEffect(() => {
      for (const optionEl of selectEl.options) {
        if (!optionEl.hasAttribute("value")) continue;
        const nextLabel = labelsByValue.get(optionEl.value);
        if (nextLabel !== undefined && optionEl.textContent !== nextLabel) {
          optionEl.textContent = nextLabel;
        }
      }
    });
  });

  createEffect(
    on(triggerElement, (element) => {
      const form = element?.form;
      if (!form) return;
      const clearResetTimer = (): void => {
        if (resetTimer !== undefined) {
          clearTimeout(resetTimer);
          resetTimer = undefined;
        }
      };
      const onResetStart = (): void => {
        resettingForm = true;
        clearResetTimer();
        resetTimer = setTimeout(() => {
          resetTimer = undefined;
          resettingForm = false;
        }, 0);
      };
      const onResetEnd = (): void => {
        clearResetTimer();
        resettingForm = false;
        // Native form.reset() resets <select> options to their `selected` HTML attribute right
        // after reset listeners run; sync defaultSelected so FormData matches the reset value.
        const selectEl = hiddenSelectElement();
        if (!selectEl) return;
        const selected = currentValue();
        for (const option of selectEl.options) {
          option.defaultSelected =
            selected !== undefined && option.hasAttribute("value") && option.value === selected;
        }
      };
      form.addEventListener("reset", onResetStart, { capture: true, passive: true });
      onCleanup(() => {
        form.removeEventListener("reset", onResetStart, true);
        clearResetTimer();
        resettingForm = false;
      });
      // Register bubble cleanup in a nested effect so it attaches after Kobalte's reset listener.
      createEffect(() => {
        form.addEventListener("reset", onResetEnd, { passive: true });
        onCleanup(() => {
          form.removeEventListener("reset", onResetEnd);
        });
      });
    }),
  );

  const acceptsRepick = (): boolean => !rebuilding;

  const [internalValue, setInternalValue] = createSignal(props.defaultValue);
  const currentValue = () => (props.value !== undefined ? props.value : internalValue());
  const findOption = (value: string | undefined): SelectOption | undefined =>
    value === undefined ? undefined : options().find((option) => option.value === value);
  const selectedOption = createMemo(() => findOption(currentValue()));

  const handleChange = (next: SelectOption | null): void => {
    if (isNativelyDisabled(triggerElement()) && !resettingForm) return;
    if (!next) {
      if (!rebuilding && props.value === undefined) setInternalValue(undefined);
      return;
    }
    const isDuplicate = next.value === currentValue();
    if (isDuplicate && rebuilding) return;
    if (props.value === undefined) setInternalValue(next.value);
    if (isDuplicate && props.allowDuplicateSelectionEvents !== true) return;
    props.onChange?.(next.value);
  };

  const [internalOpen, setInternalOpen] = createSignal(false);
  const isOpen = () => props.open ?? internalOpen();
  const handleOpenChange = (next: boolean): void => {
    if (next && isNativelyDisabled(triggerElement())) return;
    if (props.open === undefined) setInternalOpen(next);
    props.onOpenChange?.(next);
  };

  onMount(() => {
    if (
      props.open === undefined &&
      props.defaultOpen &&
      !props.disabled &&
      !isNativelyDisabled(triggerElement())
    ) {
      setInternalOpen(true);
    }
  });

  const accessibleName = () => props["aria-label"] ?? props.ariaLabel;
  const size = () => props.size ?? (props.variant === "pill" ? "sm" : "md");

  const fallbackText = () => {
    const value = currentValue();
    const isLoading = options().length === 0 && Boolean(props.placeholder);
    if (!value || isLoading) return props.placeholder;
    const formatter = props.formatUnknownValue ?? ui.messages().primitives.selectUnavailableValue;
    return formatter(value);
  };

  return (
    <KobalteSelect<SelectOption>
      options={options()}
      optionValue="value"
      optionTextValue="label"
      optionDisabled="disabled"
      value={selectedOption() ?? null}
      defaultValue={findOption(props.defaultValue)}
      onChange={handleChange}
      open={isOpen()}
      onOpenChange={handleOpenChange}
      placeholder={props.placeholder}
      disabled={props.disabled}
      name={props.name}
      disallowEmptySelection
      allowDuplicateSelectionEvents={acceptsRepick()}
      sameWidth={true}
      gutter={4}
      flip={true}
      class={cn("relative flex min-w-0 flex-col gap-1.5", props.class)}
      itemComponent={(itemProps) => (
        <KobalteSelect.Item
          item={itemProps.item}
          class={cn(
            "relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm text-popover-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
            touchTargetClass(props.touchTarget),
          )}
        >
          <div class="flex min-w-0 flex-1 items-center gap-2">
            <Show when={itemProps.item.rawValue.icon}>
              {(icon) => (
                <span class="inline-flex shrink-0 items-center text-muted-foreground">
                  {icon()}
                </span>
              )}
            </Show>
            <div class="flex min-w-0 flex-1 flex-col">
              <KobalteSelect.ItemLabel class="truncate">
                {itemProps.item.rawValue.label}
              </KobalteSelect.ItemLabel>
              <Show when={itemProps.item.rawValue.description}>
                <KobalteSelect.ItemDescription class="truncate text-xs text-muted-foreground">
                  {itemProps.item.rawValue.description}
                </KobalteSelect.ItemDescription>
              </Show>
            </div>
          </div>
          <KobalteSelect.ItemIndicator class="shrink-0 text-primary">
            <IconCheck size={14} />
          </KobalteSelect.ItemIndicator>
        </KobalteSelect.Item>
      )}
    >
      <Show when={props.label}>
        <KobalteSelect.Label
          class={cn("text-sm font-medium leading-none text-foreground", props.labelClass)}
        >
          {props.label}
        </KobalteSelect.Label>
      </Show>
      <div class="contents" ref={isolateFormEvents}>
        <KobalteSelect.HiddenSelect
          ref={(element: HTMLSelectElement) => {
            setHiddenSelectElement(element);
          }}
        />
      </div>
      <KobalteSelect.Trigger
        ref={(element: HTMLButtonElement) => {
          setTriggerElement(element);
          if (typeof props.ref === "function") props.ref(element);
        }}
        role="combobox"
        id={props.id}
        title={props.title}
        data-testid={props["data-testid"]}
        data-value={currentValue()}
        aria-label={props.label ? undefined : accessibleName()}
        aria-describedby={props["aria-describedby"]}
        aria-disabled={props["aria-disabled"]}
        class={cn(
          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background text-foreground shadow-sm transition-colors hover:border-ring/50 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50",
          TRIGGER_SIZES[size()],
          props.variant === "pill" && TRIGGER_PILL,
          touchTargetClass(props.touchTarget),
        )}
      >
        <Show
          when={selectedOption()}
          fallback={
            <span class="min-w-0 flex-1 truncate text-left text-muted-foreground">
              {fallbackText()}
            </span>
          }
        >
          {(option) => <span class="min-w-0 flex-1 truncate text-left">{option().label}</span>}
        </Show>
        <KobalteSelect.Icon class="inline-flex shrink-0 items-center text-muted-foreground transition-transform duration-150 data-[expanded]:rotate-180">
          <IconChevronDown size={14} />
        </KobalteSelect.Icon>
      </KobalteSelect.Trigger>
      <KobalteSelect.Portal>
        <div
          role="region"
          data-kb-top-layer=""
          aria-label={
            props.label
              ? ui.messages().primitives.selectOptionsFor(props.label)
              : accessibleName()
                ? ui.messages().primitives.selectOptionsFor(accessibleName()!)
                : ui.messages().primitives.selectOptions
          }
        >
          <KobalteSelect.Content class="z-50 min-w-[8rem] max-w-[calc(100vw-1rem)] overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md [transform-origin:var(--kb-popper-content-transform-origin)] data-[expanded]:animate-[pelen-pop-in_150ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards]">
            <KobalteSelect.Listbox class="max-h-60 overflow-y-auto focus:outline-none" />
          </KobalteSelect.Content>
        </div>
      </KobalteSelect.Portal>
    </KobalteSelect>
  );
}
