import { children, createUniqueId, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { Label } from "./label.js";

/** Accessibility wiring handed to the {@link Field} render function. */
export interface FieldRenderProps {
  /** Id to place on the form control so the label targets it. */
  readonly id: string;
  /** Space-separated description/error ids for `aria-describedby`, or `undefined` when neither is shown. */
  readonly describedBy: string | undefined;
  /** Whether an error is currently displayed. */
  readonly invalid: boolean;
}

/** Props for {@link Field}. */
export interface FieldProps {
  /** Visible label text associated with the control. */
  label: JSX.Element;
  /** Control id; a unique id is generated when omitted. */
  id?: string;
  /** Helper text rendered below the control and referenced by `aria-describedby`. */
  description?: JSX.Element;
  /** Error message; when present the field is invalid and the message is announced via `role="alert"`. */
  error?: JSX.Element;
  /** Additional classes merged onto the field wrapper. */
  class?: string;
  /** Render function receiving the id, `describedBy`, and invalid state for the control. */
  children: (field: FieldRenderProps) => JSX.Element;
}

function hasContent(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasContent);
  }
  return value !== undefined && value !== null && value !== false && value !== "";
}

/**
 * Label + control + description + error layout with automatic ARIA wiring.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Field, Input } from "@pelen/kit/ui";
 *
 * export function ApiBaseField() {
 *   const [url, setUrl] = createSignal("");
 *   const error = () => (url() && !url().startsWith("https://") ? "Must start with https://" : undefined);
 *   return (
 *     <Field label="API base URL" description="Used for every provider request." error={error()}>
 *       {(field) => (
 *         <Input
 *           id={field.id}
 *           aria-describedby={field.describedBy}
 *           invalid={field.invalid}
 *           value={url()}
 *           onInput={(event) => setUrl(event.currentTarget.value)}
 *         />
 *       )}
 *     </Field>
 *   );
 * }
 * ```
 */
export function Field(props: FieldProps): JSX.Element {
  const generatedId = createUniqueId();
  const id = () => props.id ?? `field-${generatedId}`;
  const descriptionId = () => `${id()}-description`;
  const errorId = () => `${id()}-error`;
  const description = children(() => props.description);
  const error = children(() => props.error);
  const hasDescription = () => hasContent(description());
  const invalid = () => hasContent(error());

  const field: FieldRenderProps = {
    get id() {
      return id();
    },
    get describedBy() {
      const ids: string[] = [];
      if (hasDescription()) {
        ids.push(descriptionId());
      }
      if (invalid()) {
        ids.push(errorId());
      }
      return ids.length > 0 ? ids.join(" ") : undefined;
    },
    get invalid() {
      return invalid();
    },
  };

  return (
    <div class={cn("flex flex-col gap-1.5", props.class)}>
      <Label for={id()}>{props.label}</Label>
      {props.children(field)}
      <Show when={hasDescription()}>
        <p id={descriptionId()} class="text-sm text-muted-foreground">
          {description()}
        </p>
      </Show>
      <Show when={invalid()}>
        <p id={errorId()} role="alert" class="text-sm font-medium text-destructive">
          {error()}
        </p>
      </Show>
    </div>
  );
}
