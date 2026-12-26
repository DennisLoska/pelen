import { batch, createMemo, createSignal, createUniqueId, For, Show, type JSX } from "solid-js";
import { resolveScorerConfig, type EvalScorerParameter } from "../../eval/index.js";
import { usePelenUi } from "../i18n/index.js";
import { Alert, AlertDescription } from "../primitives/alert.js";
import { Badge } from "../primitives/badge.js";
import { Button } from "../primitives/button.js";
import { Input } from "../primitives/input.js";
import { Label } from "../primitives/label.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import { Textarea } from "../primitives/textarea.js";

type Config = Readonly<Record<string, unknown>>;

const NUMBER_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** Returns a copy of the config without the given keys. @internal */
export function omitConfigKeys(config: Config, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([key]) => !keys.includes(key)));
}

function sameValue(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((item, index) => item === b[index])
    : a === b;
}

function parseDraft(parameter: EvalScorerParameter, text: string): unknown {
  if (parameter.type === "number") {
    const trimmed = text.trim();
    const value = Number(trimmed);
    // Unparseable text is stored as text, so validation flags it instead of hiding it.
    return NUMBER_TEXT.test(trimmed) && Number.isFinite(value) ? value : text;
  }
  return parameter.type === "string_list"
    ? text.split(/\r?\n/).map((item) => item.trim()).filter((item) => item.length > 0)
    : text;
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return value.join("\n");
  }
  return JSON.stringify(value) ?? "";
}

function numberConstraint(parameter: Extract<EvalScorerParameter, { type: "number" }>): string | undefined {
  const { min, max, integer, unit } = parameter;
  let range: string | undefined;
  if (min !== undefined && max !== undefined) range = `from ${min} to ${max}`;
  else if (min !== undefined) range = `at least ${min}`;
  else if (max !== undefined) range = `at most ${max}`;

  if (range === undefined) return integer === true ? "Whole number." : undefined;
  const sentence = `${integer === true ? "whole number " : ""}${range}${unit ? ` ${unit}` : ""}.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

function constraintText(parameter: EvalScorerParameter): string | undefined {
  switch (parameter.type) {
    case "number":
      return numberConstraint(parameter);
    case "string":
      return parameter.maxLength !== undefined ? `Up to ${parameter.maxLength} characters.` : undefined;
    case "string_list":
      return `One item per line${parameter.maxItems !== undefined ? `, up to ${parameter.maxItems}` : ""}.`;
    default:
      return undefined;
  }
}

function ParameterField(props: {
  parameter: EvalScorerParameter;
  config: Config;
  issue: string | undefined;
  disabled: boolean;
  onChange: (value: unknown) => void;
}): JSX.Element {
  const id = createUniqueId();
  let root: HTMLDivElement | undefined;
  const [draft, setDraft] = createSignal<string | undefined>(undefined);

  // The raw stored value, even when invalid, so the control shows what validation complains about.
  const effective = (): unknown => {
    const { key } = props.parameter;
    const stored = Object.hasOwn(props.config, key) ? props.config[key] : undefined;
    return stored === undefined ? props.parameter.default : stored;
  };
  // The draft wins only while it still means the stored value, so outside edits always show.
  const text = (): string => {
    const current = draft();
    return current !== undefined && sameValue(parseDraft(props.parameter, current), effective())
      ? current
      : formatValue(effective());
  };
  const edit = (next: string): void => {
    batch(() => {
      setDraft(next);
      props.onChange(parseDraft(props.parameter, next));
    });
  };
  const reset = (): void => {
    batch(() => {
      setDraft(undefined);
      props.onChange(props.parameter.default);
    });
    // Select also renders an aria-hidden proxy input, so look for its trigger first.
    const control =
      root?.querySelector<HTMLElement>("[role=combobox]") ??
      root?.querySelector<HTMLElement>("input, textarea");
    control?.focus();
  };

  const help = () =>
    [props.parameter.description, constraintText(props.parameter)].filter(Boolean).join(" ");
  const describedBy = () =>
    [help() ? `${id}-help` : "", props.issue ? `${id}-error` : ""].filter(Boolean).join(" ") ||
    undefined;

  const heading = (): JSX.Element => {
    const parameter = props.parameter;
    switch (parameter.type) {
      case "boolean":
        return (
          <div role="group" aria-label={parameter.label} aria-describedby={describedBy()}>
            <Switch
              label={parameter.label}
              checked={effective() === true}
              disabled={props.disabled}
              onChange={(checked) => props.onChange(checked)}
            />
          </div>
        );
      case "enum":
        return <span class="text-sm font-medium leading-none text-foreground">{parameter.label}</span>;
      default:
        return <Label for={id}>{parameter.label}</Label>;
    }
  };

  const control = (): JSX.Element => {
    const parameter = props.parameter;
    switch (parameter.type) {
      case "boolean":
        return undefined;
      case "enum": {
        const options = parameter.options.map((option) => ({
          value: option.value,
          label: option.label ?? option.value,
        }));
        return (
          <div role="group" aria-label={parameter.label} aria-describedby={describedBy()}>
            <Select
              ariaLabel={parameter.label}
              options={options}
              value={formatValue(effective())}
              disabled={props.disabled}
              onChange={(value) => props.onChange(value)}
            />
          </div>
        );
      }
      case "number":
        return (
          <div class="flex items-center gap-2">
            <Input
              id={id}
              inputmode="decimal"
              value={text()}
              disabled={props.disabled}
              invalid={props.issue !== undefined}
              aria-describedby={describedBy()}
              onInput={(event) => edit(event.currentTarget.value)}
              class="font-mono tabular-nums"
            />
            <Show when={parameter.unit}>
              <span aria-hidden="true" class="shrink-0 text-xs text-muted-foreground">{parameter.unit}</span>
            </Show>
          </div>
        );
      default:
        return parameter.type === "string_list" || parameter.multiline === true ? (
          <Textarea
            id={id}
            rows={3}
            value={text()}
            disabled={props.disabled}
            invalid={props.issue !== undefined}
            aria-describedby={describedBy()}
            onInput={(event) => edit(event.currentTarget.value)}
          />
        ) : (
          <Input
            id={id}
            value={text()}
            disabled={props.disabled}
            invalid={props.issue !== undefined}
            aria-describedby={describedBy()}
            onInput={(event) => edit(event.currentTarget.value)}
          />
        );
    }
  };

  return (
    <div
      ref={(element) => {
        root = element;
      }}
      data-scorer-parameter={props.parameter.key}
      class="flex min-w-0 flex-col gap-1.5"
    >
      <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
        {heading()}
        <Show
          when={!sameValue(effective(), props.parameter.default)}
          fallback={<Badge variant="secondary" class="text-[10px]">Default</Badge>}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="h-7 px-2 text-xs"
            disabled={props.disabled}
            aria-label={usePelenUi().messages().eval.resetParameterToDefault(props.parameter.label)}
            onClick={reset}
          >
            Reset
          </Button>
        </Show>
      </div>
      {control()}
      <Show when={help()}>
        <p id={`${id}-help`} class="break-words text-xs text-muted-foreground">{help()}</p>
      </Show>
      <Show when={props.issue}>
        <p id={`${id}-error`} role="alert" class="break-words text-xs font-medium text-destructive">
          {props.issue}
        </p>
      </Show>
    </div>
  );
}

/** Typed controls for the Scorer Parameters of a Custom Scorer. @internal */
export function ScorerParameterFields(props: {
  parameters: readonly EvalScorerParameter[];
  config: Config;
  /** Set while the config JSON cannot be parsed. */
  disabled: boolean;
  onConfigChange: (config: Record<string, unknown>) => void;
}): JSX.Element {
  const issues = createMemo(
    () =>
      new Map(
        resolveScorerConfig(props.parameters, props.config).issues.map((issue) => [issue.key, issue.message]),
      ),
  );
  const change = (parameter: EvalScorerParameter, value: unknown): void =>
    props.onConfigChange(
      sameValue(value, parameter.default)
        ? omitConfigKeys(props.config, [parameter.key])
        : { ...props.config, [parameter.key]: value },
    );
  const resetAll = (): void =>
    props.onConfigChange(omitConfigKeys(props.config, props.parameters.map((parameter) => parameter.key)));

  return (
    <div class="@container">
      <fieldset class="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3">
        <legend class="px-1 text-sm font-medium text-foreground">Parameters</legend>
        <Show when={props.disabled}>
          <Alert variant="warning">
            <AlertDescription>
              Config JSON is invalid. Fix it under Advanced JSON to edit parameters here.
            </AlertDescription>
          </Alert>
        </Show>
        <div class="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
          <For each={props.parameters}>
            {(parameter) => (
              <ParameterField
                parameter={parameter}
                config={props.config}
                issue={issues().get(parameter.key)}
                disabled={props.disabled}
                onChange={(value) => change(parameter, value)}
              />
            )}
          </For>
        </div>
        <div class="flex justify-end">
          <Button type="button" variant="outline" size="sm" disabled={props.disabled} onClick={resetAll}>
            Reset to defaults
          </Button>
        </div>
      </fieldset>
    </div>
  );
}
