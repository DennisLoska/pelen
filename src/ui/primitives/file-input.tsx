import { Show, children, createEffect, createSignal, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconUpload } from "../icons.js";

/** Props for {@link FileInput}. */
export interface FileInputProps {
  /** Comma-separated file types or extensions forwarded to the hidden file input. */
  accept?: string;
  /** Allows choosing multiple files when `true`. @default false */
  multiple?: boolean;
  /** Disables the trigger button and hidden file input when `true`. @default false */
  disabled?: boolean;
  /** Called with the selected files whenever one or more files are picked. */
  onFiles: (files: File[]) => void;
  /** Optional DOM identifier forwarded to the hidden file input. */
  id?: string;
  /** Form field name forwarded to the hidden file input. */
  name?: string;
  /** Test identifier forwarded to the trigger button. */
  "data-testid"?: string;
  /** Accessible `aria-label` forwarded to the trigger button. */
  "aria-label"?: string;
  /** Additional classes merged onto the trigger button. */
  class?: string;
  /** Optional custom trigger content replacing the default icon and label. */
  children?: JSX.Element;
}

/**
 * Accessible button-triggered file picker paired with a hidden `<input type="file">`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { FileInput } from "@pelen/kit/ui";
 *
 * export function AvatarUpload() {
 *   const [names, setNames] = createSignal<string[]>([]);
 *   return (
 *     <FileInput
 *       accept="image/png,image/jpeg"
 *       onFiles={(files) => setNames(files.map((file) => file.name))}
 *     >
 *       <span>{names().length > 0 ? names().join(", ") : "Upload avatar"}</span>
 *     </FileInput>
 *   );
 * }
 * ```
 */
export function FileInput(props: FileInputProps): JSX.Element {
  const ui = usePelenUi();
  let inputRef: HTMLInputElement | undefined;
  const resolvedChildren = children(() => props.children);
  const hasChildren = (): boolean => {
    const slot = resolvedChildren();
    return slot != null && slot !== false;
  };

  const handleClick = (): void => {
    if (!props.disabled) {
      inputRef?.click();
    }
  };

  const handleChange: JSX.EventHandler<HTMLInputElement, Event> = (e) => {
    const files = Array.from(e.currentTarget.files ?? []);
    e.currentTarget.value = "";
    if (!props.disabled && files.length > 0) {
      props.onFiles(files);
    }
  };

  return (
    <>
      <input
        ref={(el) => {
          inputRef = el;
        }}
        type="file"
        id={props.id}
        name={props.name}
        accept={props.accept}
        multiple={props.multiple}
        disabled={props.disabled}
        tabIndex={-1}
        aria-hidden="true"
        class="sr-only"
        onChange={handleChange}
      />
      <button
        type="button"
        disabled={props.disabled}
        aria-label={props["aria-label"]}
        data-testid={props["data-testid"]}
        class={cn(
          "inline-flex min-h-11 md:min-h-0 h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
          props.class,
        )}
        onClick={handleClick}
      >
        <Show
          when={hasChildren()}
          fallback={
            <>
              <IconUpload size={16} aria-hidden="true" />
              <span>
                {props.multiple
                  ? ui.messages().primitives.fileChooseMultiple
                  : ui.messages().primitives.fileChooseSingle}
              </span>
            </>
          }
        >
          {resolvedChildren()}
        </Show>
      </button>
    </>
  );
}

/** Props for {@link FileDropzone}. */
export interface FileDropzoneProps {
  /** Comma-separated file types or extensions forwarded to the hidden file input. */
  accept?: string;
  /** Allows choosing or dropping multiple files when `true`. @default false */
  multiple?: boolean;
  /** Disables clicking, dragging, and dropping when `true`. @default false */
  disabled?: boolean;
  /** Called with the selected or dropped files whenever one or more files are provided. */
  onFiles: (files: File[]) => void;
  /** Primary heading text shown inside the default dropzone layout. */
  title?: string;
  /** Secondary helper text shown below the title in the default dropzone layout. */
  description?: string;
  /** Optional DOM identifier forwarded to the hidden file input. */
  id?: string;
  /** Form field name forwarded to the hidden file input. */
  name?: string;
  /** Test identifier forwarded to the dropzone button. */
  "data-testid"?: string;
  /** Accessible `aria-label` forwarded to the dropzone button. */
  "aria-label"?: string;
  /** Additional classes merged onto the dropzone button. */
  class?: string;
  /** Optional custom dropzone content replacing the default icon, title, and description. */
  children?: JSX.Element;
}

/**
 * Accessible drag-and-drop file upload zone paired with a hidden `<input type="file">`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { FileDropzone } from "@pelen/kit/ui";
 *
 * export function DocumentDropzone() {
 *   const [count, setCount] = createSignal(0);
 *   return (
 *     <FileDropzone
 *       multiple
 *       accept=".pdf,.txt"
 *       title="Drop documents here"
 *       description={`Selected ${count()} files`}
 *       onFiles={(files) => setCount(files.length)}
 *     />
 *   );
 * }
 * ```
 */
export function FileDropzone(props: FileDropzoneProps): JSX.Element {
  const ui = usePelenUi();
  let inputRef: HTMLInputElement | undefined;
  let dragDepth = 0;
  const [dragging, setDragging] = createSignal(false);
  const resolvedChildren = children(() => props.children);
  const hasChildren = (): boolean => {
    const slot = resolvedChildren();
    return slot != null && slot !== false;
  };

  createEffect(() => {
    if (props.disabled) {
      dragDepth = 0;
      setDragging(false);
    }
  });

  const handleClick = (): void => {
    if (!props.disabled) {
      inputRef?.click();
    }
  };

  const handleChange: JSX.EventHandler<HTMLInputElement, Event> = (e) => {
    const files = Array.from(e.currentTarget.files ?? []);
    e.currentTarget.value = "";
    if (props.disabled) {
      return;
    }
    const selected = props.multiple ? files : files.slice(0, 1);
    if (selected.length > 0) {
      props.onFiles(selected);
    }
  };

  const handleDragEnter: JSX.EventHandler<HTMLButtonElement, DragEvent> = (e) => {
    e.preventDefault();
    if (props.disabled) {
      return;
    }
    dragDepth += 1;
    setDragging(true);
  };

  const handleDragOver: JSX.EventHandler<HTMLButtonElement, DragEvent> = (e) => {
    e.preventDefault();
    if (props.disabled) {
      return;
    }
    if (!dragging()) {
      setDragging(true);
    }
  };

  const handleDragLeave: JSX.EventHandler<HTMLButtonElement, DragEvent> = (e) => {
    e.preventDefault();
    if (props.disabled) {
      return;
    }
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      setDragging(false);
    }
  };

  const handleDrop: JSX.EventHandler<HTMLButtonElement, DragEvent> = (e) => {
    e.preventDefault();
    dragDepth = 0;
    setDragging(false);
    if (props.disabled) {
      return;
    }
    const files = Array.from(e.dataTransfer?.files ?? []);
    const selected = props.multiple ? files : files.slice(0, 1);
    if (selected.length > 0) {
      props.onFiles(selected);
    }
  };

  return (
    <>
      <input
        ref={(el) => {
          inputRef = el;
        }}
        type="file"
        id={props.id}
        name={props.name}
        accept={props.accept}
        multiple={props.multiple}
        disabled={props.disabled}
        tabIndex={-1}
        aria-hidden="true"
        class="sr-only"
        onChange={handleChange}
      />
      <button
        type="button"
        disabled={props.disabled}
        aria-label={props["aria-label"]}
        data-testid={props["data-testid"]}
        data-dragging={!props.disabled && dragging() ? "true" : undefined}
        class={cn(
          "flex w-full min-h-28 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-input bg-background px-4 py-6 text-center text-sm text-foreground transition-colors hover:border-ring/50 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 data-[dragging=true]:border-primary data-[dragging=true]:bg-accent/50",
          props.class,
        )}
        onClick={handleClick}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <Show
          when={hasChildren()}
          fallback={
            <>
              <IconUpload size={20} class="text-muted-foreground" aria-hidden="true" />
              <span class="font-medium text-foreground">
                {props.title ??
                  (props.multiple
                    ? ui.messages().primitives.fileDropMultiple
                    : ui.messages().primitives.fileDropSingle)}
              </span>
              <Show when={props.description}>
                <span class="text-xs text-muted-foreground">{props.description}</span>
              </Show>
              <Show when={props.accept && !props.description?.includes(props.accept)}>
                <span class="text-xs text-muted-foreground">
                  {ui.messages().primitives.fileAccepted(props.accept!)}
                </span>
              </Show>
            </>
          }
        >
          {resolvedChildren()}
        </Show>
      </button>
    </>
  );
}
