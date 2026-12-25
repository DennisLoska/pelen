import { PelenAssertionError } from "./errors.js";

/** Option to pick: its `data-key` value, or its accessible label (exact for a string, searched for a RegExp). */
export type OptionChoice =
  | string
  | {
      /** Accessible label to match: exact for a string, searched for a RegExp. */
      readonly label: string | RegExp;
    };

/** One option of a Select control. */
export interface SelectOptionEntry {
  /** Option value: `data-key` in a listbox, `value` in a native `<select>`. */
  readonly value: string;
  /** Visible or accessible option label. */
  readonly label: string;
}

/** Wait limits of the Playwright-compatible Select helpers. */
export interface SelectWaitOptions {
  /** Maximum total wait time in milliseconds for the helper call. @default 5000 */
  readonly timeoutMs?: number;
  /** Interval in milliseconds between polls. @default 50 */
  readonly pollIntervalMs?: number;
}

/** Part of a DOM element that {@link listOptions} reads inside the browser. */
export interface SelectOptionNodeLike {
  /** Text of the element and its descendants. */
  readonly textContent: string | null;
  /** Document used to resolve `aria-labelledby` ids. */
  readonly ownerDocument: {
    /**
     * Looks up an element by its `id` attribute.
     * @param id - Element id.
     * @returns The matching element, or `null`.
     */
    getElementById(id: string): { readonly textContent: string | null } | null;
  } | null;
  /**
   * Reads one attribute.
   * @param name - Attribute name.
   * @returns The attribute value, or `null` when it is absent.
   */
  getAttribute(name: string): string | null;
}

/** Part of a Playwright `Page` the Select helpers use; a real `Page` satisfies it. */
export interface PlaywrightPageLike {
  /** Keyboard used to close a listbox. */
  readonly keyboard: {
    /**
     * Presses a single key.
     * @param key - Key name, such as `"Escape"`.
     */
    press(key: string): Promise<void>;
  };
  /**
   * Finds elements in the page.
   * @param selector - CSS selector.
   * @returns A locator for the matching elements.
   */
  locator(selector: string): PlaywrightLocatorLike;
}

/** Part of a Playwright `Locator` the Select helpers use; a real `Locator` satisfies it. */
export interface PlaywrightLocatorLike {
  /**
   * Counts matching elements without waiting.
   * @returns Resolves to the number of matches.
   */
  count(): Promise<number>;
  /**
   * Checks whether the element is enabled.
   * @param options - Read timeout in milliseconds.
   * @returns Resolves to `true` when the element is enabled.
   */
  isEnabled(options?: { timeout?: number }): Promise<boolean>;
  /**
   * Reads one attribute.
   * @param name - Attribute name.
   * @param options - Read timeout in milliseconds.
   * @returns Resolves to the attribute value, or `null` when it is absent.
   */
  getAttribute(name: string, options?: { timeout?: number }): Promise<string | null>;
  /**
   * Reads the element text.
   * @param options - Read timeout in milliseconds.
   * @returns Resolves to the text content, or `null` when there is none.
   */
  textContent(options?: { timeout?: number }): Promise<string | null>;
  /**
   * Clicks the element.
   * @param options - Action timeout in milliseconds.
   */
  click(options?: { timeout?: number }): Promise<void>;
  /**
   * Runs a serialized function in the browser on every match.
   * @param pageFunction - Self-contained function that maps elements to entries.
   * @returns Resolves to the entries the function produced.
   */
  evaluateAll(
    pageFunction: (elements: SelectOptionNodeLike[]) => SelectOptionEntry[],
  ): Promise<SelectOptionEntry[]>;
  /**
   * Finds descendants of the element.
   * @param selector - CSS selector.
   * @returns A locator for the matching descendants.
   */
  locator(selector: string): PlaywrightLocatorLike;
  /**
   * Finds descendant options by accessible name.
   * @param role - ARIA role, always `"option"`.
   * @param options - Accessible name filter.
   * @returns A locator for the matching options.
   */
  getByRole(
    role: "option",
    options?: { name?: string | RegExp; exact?: boolean },
  ): PlaywrightLocatorLike;
  /**
   * Returns the page that owns the locator.
   * @returns The owning page.
   */
  page(): PlaywrightPageLike;
}

/** Part of a DOM element the Select helpers use; a real `Element` satisfies it. */
export interface DomElementLike {
  /** Parent element, or `null` at the root. */
  readonly parentElement: DomElementLike | null;
  /** Text of the element and its descendants. @default undefined */
  readonly textContent?: string | null;
  /** Disabled state of a form control. @default undefined */
  readonly disabled?: boolean;
  /**
   * Reads one attribute.
   * @param name - Attribute name.
   * @returns The attribute value, or `null` when it is absent.
   */
  getAttribute(name: string): string | null;
  /**
   * Tests the element against a selector.
   * @param selectors - CSS selector.
   * @returns `true` when the element matches.
   */
  matches(selectors: string): boolean;
  /**
   * Finds the first matching descendant.
   * @param selectors - CSS selector.
   * @returns The first match, or `null`.
   */
  querySelector(selectors: string): DomElementLike | null;
  /**
   * Finds all matching descendants.
   * @param selectors - CSS selector.
   * @returns The matches in document order.
   */
  querySelectorAll(selectors: string): ArrayLike<DomElementLike>;
}

/**
 * Part of a DOM document the Select helpers use; a real `Document` satisfies it.
 *
 * @typeParam E - Element type that queries return.
 */
export interface DomDocumentLike<E extends DomElementLike = DomElementLike> {
  /**
   * Finds the first matching element.
   * @param selectors - CSS selector.
   * @returns The first match, or `null`.
   */
  querySelector(selectors: string): E | null;
}

/** Part of a DOM window {@link chooseSelectValue} uses; a browser or jsdom window satisfies it. */
export interface DomWindowLike {
  /** Document that holds the control. */
  readonly document: DomDocumentLike;
  /** Event constructor of the same window. */
  readonly Event: new (type: string, init?: { bubbles?: boolean }) => unknown;
}

interface NativeOptionLike extends DomElementLike {
  readonly value: string;
}

interface NativeSelectLike extends DomElementLike {
  value: string;
  selectedIndex: number;
  readonly options?: ArrayLike<NativeOptionLike>;
  dispatchEvent(event: unknown): boolean;
}

interface Deadline {
  readonly timeoutMs: number;
  readonly pollIntervalMs: number;
  readonly endsAt: number;
}

const COMBOBOX = '[role="combobox"]';
const OPTION = '[role="option"]';
/** Playwright reads `timeout: 0` as unlimited, and a tiny timeout would hide our own diagnostics. */
const MIN_READ_TIMEOUT_MS = 1_000;

function assertionError(operator: string, message: string, expected: unknown, actual: unknown): PelenAssertionError {
  return new PelenAssertionError({ operator, message: `${operator}: ${message}`, expected, actual });
}

function startDeadline(options: SelectWaitOptions = {}): Deadline {
  const { timeoutMs = 5_000, pollIntervalMs = 50 } = options;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError(`timeoutMs must be a finite number of at least 0, received ${timeoutMs}`);
  }
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0) {
    throw new RangeError(`pollIntervalMs must be a finite number above 0, received ${pollIntervalMs}`);
  }
  return { timeoutMs, pollIntervalMs, endsAt: Date.now() + timeoutMs };
}

function readTimeout(deadline: Deadline): { timeout: number } {
  return { timeout: Math.max(deadline.endsAt - Date.now(), MIN_READ_TIMEOUT_MS) };
}

async function pollUntil(deadline: Deadline, check: () => Promise<boolean>): Promise<boolean> {
  for (;;) {
    if (await check()) return true;
    const remainingMs = deadline.endsAt - Date.now();
    if (remainingMs <= 0) return false;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.min(deadline.pollIntervalMs, remainingMs));
    });
  }
}

/** Quotes a CSS string; JSON escapes such as `\n` have a different meaning in CSS. */
function cssString(value: string): string {
  let escaped = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    const unsafe = code < 0x20 || code === 0x7f || char === '"' || char === "\\";
    escaped += unsafe ? `\\${code.toString(16)} ` : char;
  }
  return `"${escaped}"`;
}

/** Uses `search`, which ignores the `lastIndex` state of global and sticky expressions. */
function matchesText(actual: string, expected: string | RegExp): boolean {
  return typeof expected === "string" ? actual === expected : actual.search(expected) !== -1;
}

async function readAttribute(
  locator: PlaywrightLocatorLike,
  name: string,
  deadline: Deadline,
): Promise<string | null> {
  return (await locator.count()) === 0 ? null : locator.getAttribute(name, readTimeout(deadline));
}

async function openListbox(
  trigger: PlaywrightLocatorLike,
  deadline: Deadline,
  operator: string,
): Promise<PlaywrightLocatorLike> {
  const last: { state: "missing" | "disabled" } = { state: "missing" };
  const enabled = await pollUntil(deadline, async () => {
    if ((await trigger.count()) === 0) {
      last.state = "missing";
      return false;
    }
    last.state = "disabled";
    return trigger.isEnabled(readTimeout(deadline));
  });
  if (!enabled) {
    throw assertionError(operator, `the trigger was ${last.state} after ${deadline.timeoutMs} ms`, "enabled", last.state);
  }

  // Click at most once: a second click would close the listbox again.
  if ((await readAttribute(trigger, "aria-expanded", deadline)) !== "true") {
    await trigger.click(readTimeout(deadline));
  }

  const found: { listbox: PlaywrightLocatorLike | null } = { listbox: null };
  await pollUntil(deadline, async () => {
    if ((await readAttribute(trigger, "aria-expanded", deadline)) !== "true") return false;
    const controlsId = await readAttribute(trigger, "aria-controls", deadline);
    if (controlsId === null || controlsId === "") return false;
    const listbox = trigger.page().locator(`[id=${cssString(controlsId)}]`);
    if ((await listbox.count()) === 0) return false;
    found.listbox = listbox;
    return true;
  });
  if (found.listbox === null) {
    throw assertionError(operator, `the listbox did not open within ${deadline.timeoutMs} ms`, "open", "closed");
  }
  return found.listbox;
}

async function waitForClose(listbox: PlaywrightLocatorLike, deadline: Deadline, operator: string): Promise<void> {
  const closed = await pollUntil(deadline, async () => (await listbox.count()) === 0);
  if (!closed) {
    throw assertionError(operator, `the listbox did not close within ${deadline.timeoutMs} ms`, "closed", "open");
  }
}

function readOptions(listbox: PlaywrightLocatorLike): Promise<SelectOptionEntry[]> {
  // Playwright serializes this function into the page, so it must not use anything declared outside it.
  return listbox.locator(OPTION).evaluateAll((nodes) =>
    nodes.map((node) => {
      const labelled = (node.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => (id === "" ? "" : (node.ownerDocument?.getElementById(id)?.textContent ?? "").trim()))
        .filter((part) => part !== "")
        .join(" ");
      return {
        value: node.getAttribute("data-key") ?? "",
        label: labelled === "" ? (node.textContent ?? "").replace(/\s+/g, " ").trim() : labelled,
      };
    }),
  );
}

/**
 * Opens a Select, clicks one option and waits until the listbox has closed.
 *
 * An already open listbox is reused. When the option is missing or ambiguous, the error lists the
 * available options and the listbox stays open for screenshots and traces.
 *
 * @param trigger - Locator of the `role="combobox"` trigger.
 * @param choice - Option `data-key`, or an object with its accessible label.
 * @param options - Wait limits.
 * @throws {@link PelenAssertionError} Rejects when the control or option is missing, disabled or does not respond in time.
 * @remarks Rejects with a `RangeError` when a wait limit is invalid.
 * @example
 * ```ts
 * import { chooseOption, type PlaywrightPageLike } from "@pelen/kit/testing";
 *
 * // Pass the Playwright `page` fixture.
 * export async function pickProvider(page: PlaywrightPageLike): Promise<void> {
 *   await chooseOption(page.locator("#provider"), "openai");
 *   await chooseOption(page.locator("#theme"), { label: /dark/i });
 * }
 * ```
 */
export async function chooseOption(
  trigger: PlaywrightLocatorLike,
  choice: OptionChoice,
  options?: SelectWaitOptions,
): Promise<void> {
  const operator = "chooseOption";
  const deadline = startDeadline(options);
  const listbox = await openListbox(trigger, deadline, operator);
  const option =
    typeof choice === "string"
      ? listbox.locator(`${OPTION}[data-key=${cssString(choice)}]`)
      : listbox.getByRole("option", { name: choice.label, exact: typeof choice.label === "string" });

  let matches = 0;
  const ready = await pollUntil(deadline, async () => {
    matches = await option.count();
    return matches === 1 && (await option.getAttribute("aria-disabled", readTimeout(deadline))) !== "true";
  });
  if (!ready) {
    const wanted = typeof choice === "string" ? `data-key ${JSON.stringify(choice)}` : `label ${String(choice.label)}`;
    if (matches === 1) {
      throw assertionError(operator, `the option with ${wanted} is disabled`, choice, "disabled");
    }
    const available = await readOptions(listbox);
    throw assertionError(
      operator,
      `${matches} options match ${wanted} after ${deadline.timeoutMs} ms, expected exactly 1. Available: ${JSON.stringify(available)}`,
      choice,
      available,
    );
  }

  await option.click(readTimeout(deadline));
  await waitForClose(listbox, deadline, operator);
}

/**
 * Waits until a Select shows the expected selection.
 *
 * Compares the trigger's `data-value` attribute when it has one, otherwise its visible text with
 * whitespace collapsed. Strings must match exactly; a RegExp may match anywhere.
 *
 * @param trigger - Locator of the `role="combobox"` trigger.
 * @param expected - Expected value or text.
 * @param options - Wait limits.
 * @throws {@link PelenAssertionError} Rejects when the selection does not match in time.
 * @remarks Rejects with a `RangeError` when a wait limit is invalid.
 * @example
 * ```ts
 * import { expectSelected, type PlaywrightPageLike } from "@pelen/kit/testing";
 *
 * // Pass the Playwright `page` fixture.
 * export async function checkProvider(page: PlaywrightPageLike): Promise<void> {
 *   await expectSelected(page.locator("#provider"), /openai/i, { timeoutMs: 2_000 });
 * }
 * ```
 */
export async function expectSelected(
  trigger: PlaywrightLocatorLike,
  expected: string | RegExp,
  options?: SelectWaitOptions,
): Promise<void> {
  const deadline = startDeadline(options);
  const last: { value: string | undefined; source: string } = {
    value: undefined,
    source: "the trigger never appeared",
  };
  const matched = await pollUntil(deadline, async () => {
    if ((await trigger.count()) === 0) return false;
    const dataValue = await trigger.getAttribute("data-value", readTimeout(deadline));
    if (dataValue === null) {
      last.value = ((await trigger.textContent(readTimeout(deadline))) ?? "").replace(/\s+/g, " ").trim();
      last.source = "compared visible text; the trigger has no data-value attribute";
    } else {
      last.value = dataValue;
      last.source = "compared data-value attribute";
    }
    return matchesText(last.value, expected);
  });
  if (!matched) {
    const wanted = typeof expected === "string" ? JSON.stringify(expected) : String(expected);
    const received = last.value === undefined ? "nothing" : JSON.stringify(last.value);
    throw assertionError(
      "expectSelected",
      `expected ${wanted}, received ${received} after ${deadline.timeoutMs} ms (${last.source})`,
      expected,
      last.value,
    );
  }
}

/**
 * Lists the options of a Select, then closes it with Escape.
 *
 * Labels come from `aria-labelledby` when present, so option descriptions are left out.
 *
 * @param trigger - Locator of the `role="combobox"` trigger.
 * @param options - Wait limits.
 * @returns Resolves to the options in display order, empty when the listbox has none.
 * @throws {@link PelenAssertionError} Rejects when the listbox does not open or close in time.
 * @remarks Rejects with a `RangeError` when a wait limit is invalid.
 * @example
 * ```ts
 * import { listOptions, type PlaywrightPageLike } from "@pelen/kit/testing";
 *
 * // Pass the Playwright `page` fixture.
 * export async function providerValues(page: PlaywrightPageLike): Promise<string[]> {
 *   const entries = await listOptions(page.locator("#provider"));
 *   return entries.map((entry) => entry.value);
 * }
 * ```
 */
export async function listOptions(
  trigger: PlaywrightLocatorLike,
  options?: SelectWaitOptions,
): Promise<SelectOptionEntry[]> {
  const operator = "listOptions";
  const deadline = startDeadline(options);
  const listbox = await openListbox(trigger, deadline, operator);
  const entries = await readOptions(listbox);
  await trigger.page().keyboard.press("Escape");
  await waitForClose(listbox, deadline, operator);
  return entries;
}

/** Walks up from the trigger and stops before an ancestor that also holds another Select. */
function findNativeSelect(trigger: DomElementLike): NativeSelectLike | null {
  for (let node: DomElementLike | null = trigger.parentElement; node !== null; node = node.parentElement) {
    if (node.querySelectorAll(COMBOBOX).length > 1) return null;
    const found = node.querySelector('[aria-hidden="true"] select') ?? node.querySelector("select");
    if (found !== null) return found as NativeSelectLike;
  }
  return null;
}

function requireNativeSelect(trigger: DomElementLike, selector: string, operator: string): NativeSelectLike {
  const found = findNativeSelect(trigger);
  if (found === null) {
    throw assertionError(operator, `no hidden <select> belongs to the control at ${JSON.stringify(selector)}`, "select", null);
  }
  return found;
}

function nativeOptions(select: NativeSelectLike): NativeOptionLike[] {
  return Array.from(select.options ?? (select.querySelectorAll("option") as ArrayLike<NativeOptionLike>));
}

function isBlankPlaceholder(option: NativeOptionLike | undefined): boolean {
  return option !== undefined && option.value === "" && (option.textContent ?? "").trim() === "";
}

/**
 * Finds the `role="combobox"` trigger of a Select from the trigger itself or a wrapper around it.
 *
 * @typeParam E - Element type of the document.
 * @param doc - Document to search.
 * @param selector - CSS selector of the trigger or a wrapper.
 * @returns The trigger element.
 * @throws {@link PelenAssertionError} when nothing matches or the match holds no trigger.
 * @example
 * ```ts
 * import { selectTrigger } from "@pelen/kit/testing";
 *
 * document.body.innerHTML = '<div id="field"><button role="combobox">OpenAI</button></div>';
 * console.log(selectTrigger(document, "#field").textContent); // "OpenAI"
 * ```
 */
export function selectTrigger<E extends DomElementLike = DomElementLike>(
  doc: DomDocumentLike<E>,
  selector: string,
): E {
  const found = doc.querySelector(selector);
  if (found === null) {
    throw assertionError("selectTrigger", `no element matched ${JSON.stringify(selector)}`, selector, null);
  }
  if (found.getAttribute("role") === "combobox") return found;
  const trigger = found.querySelector(COMBOBOX) as E | null;
  if (trigger === null) {
    throw assertionError(
      "selectTrigger",
      `${JSON.stringify(selector)} matched an element without a ${COMBOBOX} descendant`,
      COMBOBOX,
      null,
    );
  }
  return trigger;
}

/**
 * Reads the selected value of a Select from `data-value` or its hidden native `<select>`.
 *
 * @param doc - Document to search.
 * @param selector - CSS selector of the trigger or a wrapper.
 * @returns The selected value, or `null` when nothing is selected.
 * @throws {@link PelenAssertionError} when the control or its native `<select>` is missing.
 * @example
 * ```ts
 * import { selectedValue } from "@pelen/kit/testing";
 *
 * document.body.innerHTML = `
 *   <div role="group">
 *     <div aria-hidden="true"><select><option value="openai">OpenAI</option></select></div>
 *     <button id="provider" role="combobox">OpenAI</button>
 *   </div>`;
 * console.log(selectedValue(document, "#provider")); // "openai"
 * ```
 */
export function selectedValue(doc: DomDocumentLike, selector: string): string | null {
  const trigger = selectTrigger(doc, selector);
  const dataValue = trigger.getAttribute("data-value");
  if (dataValue !== null) return dataValue;
  const select = requireNativeSelect(trigger, selector, "selectedValue");
  const option = nativeOptions(select)[select.selectedIndex];
  if (option === undefined || (select.selectedIndex === 0 && isBlankPlaceholder(option))) return null;
  return option.value;
}

/**
 * Checks whether a Select is disabled by itself or by an ancestor `<fieldset disabled>`.
 *
 * As in HTML, a control inside the fieldset's first `<legend>` stays enabled.
 *
 * @param doc - Document to search.
 * @param selector - CSS selector of the trigger or a wrapper.
 * @returns `true` when the control is disabled.
 * @throws {@link PelenAssertionError} when the control is missing.
 * @example
 * ```ts
 * import { isSelectDisabled } from "@pelen/kit/testing";
 *
 * document.body.innerHTML = '<fieldset disabled><button id="provider" role="combobox">OpenAI</button></fieldset>';
 * console.log(isSelectDisabled(document, "#provider")); // true
 * ```
 */
export function isSelectDisabled(doc: DomDocumentLike, selector: string): boolean {
  const trigger = selectTrigger(doc, selector);
  if (trigger.disabled === true || trigger.getAttribute("disabled") !== null) return true;
  if (trigger.getAttribute("aria-disabled") === "true") return true;
  let child: DomElementLike = trigger;
  for (let node: DomElementLike | null = trigger.parentElement; node !== null; node = node.parentElement) {
    if (node.matches("fieldset[disabled]") && node.querySelector("legend") !== child) return true;
    child = node;
  }
  return false;
}

/**
 * Lists the options of a Select from its hidden native `<select>`, without a leading blank placeholder.
 *
 * @param doc - Document to search.
 * @param selector - CSS selector of the trigger or a wrapper.
 * @returns The options in document order.
 * @throws {@link PelenAssertionError} when the control or its native `<select>` is missing.
 * @example
 * ```ts
 * import { selectOptions } from "@pelen/kit/testing";
 *
 * document.body.innerHTML = `
 *   <div role="group">
 *     <div aria-hidden="true"><select><option></option><option value="openai">OpenAI</option></select></div>
 *     <button id="provider" role="combobox">Choose</button>
 *   </div>`;
 * console.log(selectOptions(document, "#provider")); // [{ value: "openai", label: "OpenAI" }]
 * ```
 */
export function selectOptions(doc: DomDocumentLike, selector: string): SelectOptionEntry[] {
  const select = requireNativeSelect(selectTrigger(doc, selector), selector, "selectOptions");
  const options = nativeOptions(select);
  return options
    .slice(isBlankPlaceholder(options[0]) ? 1 : 0)
    .map((option) => ({ value: option.value, label: (option.textContent ?? "").trim() }));
}

/**
 * Selects a value through the hidden native `<select>` and dispatches a bubbling `change` event.
 *
 * A failed call leaves the DOM unchanged and dispatches nothing.
 *
 * @param win - Window that holds the control.
 * @param selector - CSS selector of the trigger or a wrapper.
 * @param value - Option value to select.
 * @throws {@link PelenAssertionError} when the control or option is missing or disabled.
 * @example
 * ```ts
 * import { chooseSelectValue } from "@pelen/kit/testing";
 *
 * document.body.innerHTML = `
 *   <div role="group">
 *     <div aria-hidden="true"><select><option></option><option value="openai">OpenAI</option></select></div>
 *     <button id="provider" role="combobox">Choose</button>
 *   </div>`;
 * document.body.addEventListener("change", () => console.log("changed"));
 * chooseSelectValue(window, "#provider", "openai"); // logs "changed"
 * ```
 */
export function chooseSelectValue(win: DomWindowLike, selector: string, value: string): void {
  const operator = "chooseSelectValue";
  if (isSelectDisabled(win.document, selector)) {
    throw assertionError(operator, `the control at ${JSON.stringify(selector)} is disabled`, "enabled", "disabled");
  }
  const select = requireNativeSelect(selectTrigger(win.document, selector), selector, operator);
  const options = nativeOptions(select);
  const first = isBlankPlaceholder(options[0]) ? 1 : 0;
  const index = options.findIndex((option, position) => position >= first && option.value === value);
  const option = options[index];
  if (option === undefined) {
    const available = options.slice(first).map((entry) => entry.value);
    throw assertionError(
      operator,
      `no option has the value ${JSON.stringify(value)}. Available: ${JSON.stringify(available)}`,
      value,
      available,
    );
  }
  if (option.disabled === true || option.getAttribute("disabled") !== null) {
    throw assertionError(operator, `the option ${JSON.stringify(value)} is disabled`, "enabled", "disabled");
  }
  select.value = value;
  // A blank placeholder shares the value "" with a real empty option, so select by position too.
  if (select.selectedIndex !== index) select.selectedIndex = index;
  select.dispatchEvent(new win.Event("change", { bubbles: true }));
}
