# Zero-Dependency UI Control Test Helpers Implementation Plan

> **For agentic workers:** Execute with the `dispatch` skill, one task at a time and in order. In each task, `tester` writes the tests first and records the result, then `implementer` makes them pass and commits. Never use the emdash character (U+2014) in code, comments, docs or commit messages.

**Goal:** Add eight framework-free Select control helpers to `@pelen/kit/testing`: three for Playwright and five for DOM unit tests.

**Auto-approved:** auto-approve: true

**Architecture:** One new leaf module, `src/testing/ui-controls.ts`, imports only `./errors.js`. Playwright and DOM objects are described by small structural interfaces. A bounded poll loop drives the async helpers, and every helper assertion failure is a `PelenAssertionError`. Timers run only inside calls, so module load needs no DOM or host globals.

**Tech Stack:** TypeScript (strict, `noUncheckedIndexedAccess`), Vitest (`node`, `dom`, `ui` projects), jsdom, SolidJS testing library, Bun and Deno conformance runners.

**Spec:** `docs/specs/2026-12-25-testing-ui-controls-design.md`

## Unverified inputs

This draft was limited to the spec and five reference files. Nothing in it has been compiled or run. Check these points at the step that uses them:

| Input | Used in | Check |
| --- | --- | --- |
| `<Select>` prop names (`options`, `value`, `defaultValue`, `onChange`, `disabled`, `aria-label`) and option fields (`description`, `disabled`) | Task 2, Step 2 | Read `src/ui/primitives/select.tsx`. Adjust the fixtures, not the assertions. |
| Whether the hidden native `<option>` is marked disabled for a disabled Select option | Task 2, Step 2 | The plan does not assert this. Report what you observe. |
| Whether `npm run typecheck` covers `tests/` | Task 1, Step 3 | The red run must list the new test file. |
| Wording and format of the skill, site page and glossary | Task 3 | Read each file first and match its neighbours. |

**One refinement to the spec:** `chooseSelectValue` sets `value`, then corrects `selectedIndex` if needed. Without this, choosing a real `""` option would select the blank placeholder in front of it, because both have the value `""`.

## File map

| File | Action | Task |
| --- | --- | --- |
| `src/testing/ui-controls.ts` | Create | 1 |
| `src/testing/index.ts` | Modify | 1 |
| `tests/testing/ui-controls.test.ts` | Create | 1 |
| `tests/public-api.test.ts` | Modify | 1 |
| `tests/testing/ui-controls.dom.test.ts` | Create | 2 |
| `tests/ui/select-controls.test.tsx` | Create | 2 |
| `tests/runtimes/conformance.ts` | Modify | 2 |
| `skills/pelen-testing/SKILL.md`, `src/skills/data.ts` (generated) | Modify | 3 |
| `site/content/testing.md`, `GLOSSARY.md`, `AGENTS.md` | Modify | 3 |

---

## Task 1: Core helpers, exports, TSDoc examples, and Node + type tests

### Step 1 (`tester`): Create `tests/testing/ui-controls.test.ts`

```ts
import { runInNewContext } from "node:vm";
import type { Locator, Page } from "@playwright/test";
import type { DOMWindow } from "jsdom";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
  PelenAssertionError,
  chooseOption,
  expectSelected,
  listOptions,
  selectTrigger,
} from "../../src/testing/index.js";
import type {
  DomDocumentLike,
  DomWindowLike,
  PlaywrightLocatorLike,
  PlaywrightPageLike,
  SelectOptionEntry,
  SelectOptionNodeLike,
  SelectWaitOptions,
} from "../../src/testing/index.js";

const PASS: SelectWaitOptions = { timeoutMs: 1_000, pollIntervalMs: 1 };
const FAIL: SelectWaitOptions = { timeoutMs: 20, pollIntervalMs: 1 };

interface FakeOption {
  readonly key: string;
  readonly text: string;
  readonly labelledBy?: string;
  readonly disabled?: boolean;
}

interface FakeInit {
  readonly options?: readonly FakeOption[];
  /** Text of label elements by id, for `aria-labelledby`. */
  readonly labels?: Readonly<Record<string, string>>;
  readonly listboxId?: string;
  /** Successive `data-value` reads; the last one repeats. */
  readonly values?: readonly string[];
  readonly text?: string;
  readonly open?: boolean;
  readonly missing?: boolean;
  /** Clicking the trigger does nothing. */
  readonly inert?: boolean;
  /** Number of `isEnabled` reads that answer `false` first. */
  readonly disabledReads?: number;
  /** Number of `aria-expanded` reads that stay `"false"` after opening. */
  readonly openDelayReads?: number;
  /** Number of listbox counts that still see it after closing. */
  readonly closeDelayCounts?: number;
  readonly clickError?: Error;
}

const PROVIDERS: readonly FakeOption[] = [
  { key: "openai", text: "OpenAI" },
  { key: "openai-compatible", text: "OpenAI Compatible" },
  { key: "anthropic", text: "Anthropic" },
  { key: "retired", text: "Retired", disabled: true },
];

function decodeCss(value: string): string {
  return value.replace(/\\([0-9a-f]+) /g, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function fakeSelect(init: FakeInit = {}) {
  const options = init.options ?? PROVIDERS;
  const listboxId = init.listboxId ?? "provider-listbox";
  const values = [...(init.values ?? [])];
  const log = {
    triggerCounts: 0,
    triggerClicks: 0,
    optionClicks: [] as string[],
    selectors: [] as string[],
    timeouts: [] as number[],
    pressed: [] as string[],
  };
  let expanded = init.open ?? false;
  let mounted = expanded;
  let disabledReads = init.disabledReads ?? 0;
  let openDelay = init.openDelayReads ?? 0;
  let closeDelay = init.closeDelayCounts ?? 0;

  const record = (read?: { timeout?: number }): void => {
    log.timeouts.push(read?.timeout ?? 0);
  };
  const unexpected = (): never => {
    throw new Error("unexpected locator call");
  };
  const fakeLocator = (overrides: Partial<PlaywrightLocatorLike>): PlaywrightLocatorLike => ({
    count: unexpected,
    isEnabled: unexpected,
    getAttribute: unexpected,
    textContent: unexpected,
    click: unexpected,
    evaluateAll: unexpected,
    locator: unexpected,
    getByRole: unexpected,
    page: () => page,
    ...overrides,
  });

  const toNode = (option: FakeOption): SelectOptionNodeLike => ({
    textContent: option.text,
    ownerDocument: {
      getElementById: (id) => {
        const label = init.labels?.[id];
        return label === undefined ? null : { textContent: label };
      },
    },
    getAttribute: (name) => {
      if (name === "data-key") return option.key;
      return name === "aria-labelledby" ? (option.labelledBy ?? null) : null;
    },
  });

  const optionLocator = (matching: readonly FakeOption[]): PlaywrightLocatorLike =>
    fakeLocator({
      count: async () => (mounted ? matching.length : 0),
      getAttribute: async (name, read) => {
        record(read);
        return name === "aria-disabled" && matching[0]?.disabled === true ? "true" : null;
      },
      click: async (read) => {
        record(read);
        const picked = matching[0];
        if (picked === undefined) throw new Error("no option to click");
        log.optionClicks.push(picked.key);
        expanded = false;
      },
      // Like Playwright: rebuild the function from source, then serialize its result.
      evaluateAll: async (read) => {
        const isolated = runInNewContext(`(${read.toString()})`) as typeof read;
        return JSON.parse(JSON.stringify(isolated(matching.map(toNode)))) as SelectOptionEntry[];
      },
    });

  const listbox = fakeLocator({
    count: async () => {
      if (expanded) return 1;
      if (!mounted) return 0;
      if (closeDelay > 0) {
        closeDelay -= 1;
        return 1;
      }
      mounted = false;
      return 0;
    },
    locator: (selector) => {
      log.selectors.push(selector);
      const key = /^\[role="option"\]\[data-key="(.*)"\]$/.exec(selector)?.[1];
      return optionLocator(key === undefined ? options : options.filter((option) => option.key === decodeCss(key)));
    },
    getByRole: (_role, query) => {
      const name = query?.name ?? "";
      return optionLocator(
        options.filter((option) => {
          if (typeof name !== "string") return option.text.search(name) !== -1;
          return query?.exact === true ? option.text === name : option.text.includes(name);
        }),
      );
    },
  });

  const page: PlaywrightPageLike = {
    keyboard: {
      press: async (key) => {
        log.pressed.push(key);
        if (key === "Escape") expanded = false;
      },
    },
    locator: (selector) => {
      log.selectors.push(selector);
      const id = /^\[id="(.*)"\]$/.exec(selector)?.[1];
      return id !== undefined && decodeCss(id) === listboxId ? listbox : fakeLocator({ count: async () => 0 });
    },
  };

  const trigger = fakeLocator({
    count: async () => {
      log.triggerCounts += 1;
      return init.missing === true ? 0 : 1;
    },
    isEnabled: async (read) => {
      record(read);
      if (disabledReads === 0) return true;
      disabledReads -= 1;
      return false;
    },
    getAttribute: async (name, read) => {
      record(read);
      if (name === "data-value") return (values.length > 1 ? values.shift() : values[0]) ?? null;
      if (name === "aria-controls") return expanded ? listboxId : null;
      if (name !== "aria-expanded" || !expanded) return name === "aria-expanded" ? "false" : null;
      if (openDelay === 0) return "true";
      openDelay -= 1;
      return "false";
    },
    textContent: async (read) => {
      record(read);
      return init.text ?? "Select a provider";
    },
    click: async (read) => {
      record(read);
      log.triggerClicks += 1;
      if (init.clickError !== undefined) throw init.clickError;
      if (init.inert === true) return;
      expanded = !expanded;
      mounted = mounted || expanded;
    },
  });

  return { trigger, log, isOpen: () => expanded };
}

async function failure(promise: Promise<unknown>): Promise<PelenAssertionError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(PelenAssertionError);
  return error as PelenAssertionError;
}

describe("chooseOption", () => {
  it("opens the listbox, clicks the option by key and waits for the close animation", async () => {
    const { trigger, log, isOpen } = fakeSelect({ closeDelayCounts: 3 });
    await chooseOption(trigger, "openai", PASS);
    expect(log.triggerClicks).toBe(1);
    expect(log.optionClicks).toEqual(["openai"]);
    expect(isOpen()).toBe(false);
  });

  it("does not click a trigger that is already open", async () => {
    const { trigger, log } = fakeSelect({ open: true });
    await chooseOption(trigger, "anthropic", PASS);
    expect(log.triggerClicks).toBe(0);
    expect(log.optionClicks).toEqual(["anthropic"]);
  });

  it("waits for a late open without clicking twice", async () => {
    const { trigger, log } = fakeSelect({ openDelayReads: 3 });
    await chooseOption(trigger, "openai", PASS);
    expect(log.triggerClicks).toBe(1);
  });

  it("waits until a disabled trigger becomes enabled", async () => {
    const { trigger, log } = fakeSelect({ disabledReads: 3 });
    await chooseOption(trigger, "openai", PASS);
    expect(log.optionClicks).toEqual(["openai"]);
  });

  it("matches string labels exactly and RegExp labels by search", async () => {
    const exact = fakeSelect();
    await chooseOption(exact.trigger, { label: "OpenAI" }, PASS);
    expect(exact.log.optionClicks).toEqual(["openai"]);

    const pattern = fakeSelect();
    await chooseOption(pattern.trigger, { label: /compatible/i }, PASS);
    expect(pattern.log.optionClicks).toEqual(["openai-compatible"]);
  });

  it.each([
    ["missing", { missing: true }, "enabled", "missing"],
    ["disabled", { disabledReads: Number.POSITIVE_INFINITY }, "enabled", "disabled"],
    ["inert", { inert: true }, "open", "closed"],
    ["never closing", { closeDelayCounts: Number.POSITIVE_INFINITY }, "closed", "open"],
  ] as const)("reports a %s control", async (_name, init, expected, actual) => {
    const error = await failure(chooseOption(fakeSelect(init).trigger, "openai", FAIL));
    expect(error).toMatchObject({ operator: "chooseOption", expected, actual });
  });

  it("lists the available options for a missing option and leaves the listbox open", async () => {
    const { trigger, log, isOpen } = fakeSelect({ options: [{ key: "openai", text: "OpenAI" }] });
    const error = await failure(chooseOption(trigger, "gemini", FAIL));
    expect(error).toMatchObject({ operator: "chooseOption", expected: "gemini" });
    expect(error.actual).toEqual([{ value: "openai", label: "OpenAI" }]);
    expect(isOpen()).toBe(true);
    expect(log.pressed).toEqual([]);
  });

  it("rejects an ambiguous label without clicking", async () => {
    const { trigger, log } = fakeSelect();
    const choice = { label: /^OpenAI/ };
    const error = await failure(chooseOption(trigger, choice, FAIL));
    expect(error.expected).toBe(choice);
    expect(error.actual).toHaveLength(PROVIDERS.length);
    expect(error.message).toContain("2 options match");
    expect(log.optionClicks).toEqual([]);
  });

  it("rejects a disabled option without clicking", async () => {
    const { trigger, log } = fakeSelect();
    const error = await failure(chooseOption(trigger, "retired", FAIL));
    expect(error).toMatchObject({ operator: "chooseOption", expected: "retired", actual: "disabled" });
    expect(log.optionClicks).toEqual([]);
  });

  it("escapes quotes, backslashes and newlines in selectors", async () => {
    const key = 'a"b\\c\nd';
    const { trigger, log } = fakeSelect({ options: [{ key, text: "Odd" }], listboxId: 'list"box' });
    await chooseOption(trigger, key, PASS);
    expect(log.optionClicks).toEqual([key]);
    expect(log.selectors).toContain('[id="list\\22 box"]');
    expect(log.selectors).toContain('[role="option"][data-key="a\\22 b\\5c c\\a d"]');
  });

  it("gives every Playwright read and click a timeout of at least one second", async () => {
    const { trigger, log } = fakeSelect({ open: true });
    await chooseOption(trigger, "openai", { timeoutMs: 100, pollIntervalMs: 1 });
    expect(log.timeouts.length).toBeGreaterThan(0);
    expect(log.timeouts.every((timeout) => Number.isFinite(timeout) && timeout >= 1_000)).toBe(true);
  });

  it("propagates native Playwright errors unchanged", async () => {
    const clickError = new Error("locator.click: Target page has been closed");
    await expect(chooseOption(fakeSelect({ clickError }).trigger, "openai", PASS)).rejects.toBe(clickError);
  });
});

describe("expectSelected", () => {
  it("prefers data-value over the visible text", async () => {
    await expectSelected(fakeSelect({ values: ["openai"], text: "OpenAI" }).trigger, "openai", PASS);
  });

  it("compares an empty data-value verbatim", async () => {
    await expectSelected(fakeSelect({ values: [""], text: "None" }).trigger, "", PASS);
  });

  it("polls until the value matches", async () => {
    await expectSelected(fakeSelect({ values: ["anthropic", "anthropic", "openai"] }).trigger, "openai", PASS);
  });

  it("falls back to whitespace-collapsed visible text", async () => {
    await expectSelected(fakeSelect({ text: "  OpenAI\n   Compatible " }).trigger, "OpenAI Compatible", PASS);
  });

  it("ignores the lastIndex of a global RegExp", async () => {
    const expected = /openai/g;
    expected.lastIndex = 3;
    await expectSelected(fakeSelect({ values: ["openai"] }).trigger, expected, { timeoutMs: 0 });
  });

  it("names the compared source on a mismatch", async () => {
    const byValue = await failure(expectSelected(fakeSelect({ values: ["anthropic"] }).trigger, "openai", FAIL));
    expect(byValue).toMatchObject({ operator: "expectSelected", expected: "openai", actual: "anthropic" });
    expect(byValue.message).toContain("compared data-value attribute");
    expect(byValue.message).toContain("20 ms");

    const byText = await failure(expectSelected(fakeSelect({ text: "Anthropic" }).trigger, "OpenAI", FAIL));
    expect(byText.actual).toBe("Anthropic");
    expect(byText.message).toContain("compared visible text; the trigger has no data-value attribute");
  });

  it("reports undefined when the trigger never appears", async () => {
    const error = await failure(expectSelected(fakeSelect({ missing: true }).trigger, "openai", FAIL));
    expect(error.actual).toBeUndefined();
  });
});

describe("listOptions", () => {
  it("reads labels, closes with Escape and waits for the listbox to leave", async () => {
    const { trigger, log, isOpen } = fakeSelect({
      closeDelayCounts: 2,
      labels: { name: " OpenAI ", tier: "Paid" },
      options: [
        { key: "openai", text: "OpenAI Fast and general", labelledBy: "name  tier" },
        { key: "stale", text: "  Stale\n label ", labelledBy: "gone" },
        { key: "plain", text: "Plain" },
      ],
    });
    expect(await listOptions(trigger, PASS)).toEqual([
      { value: "openai", label: "OpenAI Paid" },
      { value: "stale", label: "Stale label" },
      { value: "plain", label: "Plain" },
    ]);
    expect(log.pressed).toEqual(["Escape"]);
    expect(isOpen()).toBe(false);
  });

  it("reuses an open listbox and returns an empty list for no options", async () => {
    const { trigger, log } = fakeSelect({ open: true, options: [] });
    expect(await listOptions(trigger, PASS)).toEqual([]);
    expect(log.triggerClicks).toBe(0);
  });

  it("reports a listbox that does not close", async () => {
    const { trigger } = fakeSelect({ closeDelayCounts: Number.POSITIVE_INFINITY });
    const error = await failure(listOptions(trigger, FAIL));
    expect(error).toMatchObject({ operator: "listOptions", expected: "closed", actual: "open" });
  });
});

describe("wait options", () => {
  const invalid: readonly SelectWaitOptions[] = [
    { timeoutMs: -1 },
    { timeoutMs: Number.NaN },
    { timeoutMs: Number.POSITIVE_INFINITY },
    { pollIntervalMs: 0 },
    { pollIntervalMs: -5 },
    { pollIntervalMs: Number.POSITIVE_INFINITY },
  ];

  it.each(invalid)("rejects %o with a RangeError", async (options) => {
    const { trigger, log } = fakeSelect();
    await expect(chooseOption(trigger, "openai", options)).rejects.toBeInstanceOf(RangeError);
    await expect(expectSelected(trigger, "openai", options)).rejects.toBeInstanceOf(RangeError);
    await expect(listOptions(trigger, options)).rejects.toBeInstanceOf(RangeError);
    expect(log.triggerCounts).toBe(0);
  });

  it("checks once without sleeping when timeoutMs is 0", async () => {
    const { trigger, log } = fakeSelect({ missing: true });
    await failure(chooseOption(trigger, "openai", { timeoutMs: 0 }));
    expect(log.triggerCounts).toBe(1);
  });
});

describe("structural types", () => {
  it("accepts real Playwright, browser and jsdom types without casts", () => {
    expectTypeOf<Locator>().toMatchTypeOf<PlaywrightLocatorLike>();
    expectTypeOf<Page>().toMatchTypeOf<PlaywrightPageLike>();
    expectTypeOf<Document>().toMatchTypeOf<DomDocumentLike>();
    expectTypeOf<typeof window>().toMatchTypeOf<DomWindowLike>();
    expectTypeOf<DOMWindow>().toMatchTypeOf<DomWindowLike>();

    const resolve = (doc: Document) => selectTrigger(doc, "#provider");
    expectTypeOf(resolve).returns.toMatchTypeOf<Element>();
  });
});
```

### Step 2 (`tester`): Update the sorted list in `tests/public-api.test.ts` (lines 328-354)

```ts
    expect(Object.keys(testing).sort()).toEqual([
      "PelenAssertionError",
      "PelenScriptError",
      "TEST_EPOCH_MS",
      "attemptRecorder",
      "chooseOption",
      "chooseSelectValue",
      "collectStream",
      "createTestRouter",
      "expectRoutes",
      "expectSelected",
      "fail",
      "formatTrace",
      "inspectableCooldownStore",
      "isSelectDisabled",
      "listOptions",
      "readChatEvents",
      "recordingEvalStore",
      "recordingUsageLedger",
      "reply",
      "runChatTurn",
      "scriptedJudge",
      "scriptedModel",
      "scriptedProvider",
      "scriptedScorer",
      "scriptedSystemProbe",
      "selectOptions",
      "selectTrigger",
      "selectedValue",
      "sequentialIds",
      "systemSnapshot",
      "testClock",
      "testSessionStore",
      "traceRouter",
    ]);
```

### Step 3 (`tester`): Record the red run

```bash
npx vitest run --project node tests/testing/ui-controls.test.ts
npm run build && npx vitest run tests/public-api.test.ts
npm run typecheck
```

Expected:
- The helper tests fail because `chooseOption`, `expectSelected` and `listOptions` are not functions. The type-only test may pass at runtime.
- The public API test fails and lists the eight missing names.
- `typecheck` reports missing exports in `tests/testing/ui-controls.test.ts`. If it does not mention that file, `tests/` is outside the type program and the `expectTypeOf` checks prove nothing. Stop and report that.

### Step 4 (`implementer`): Create `src/testing/ui-controls.ts`

```ts
import { PelenAssertionError } from "./errors.js";

/** Option to pick: its `data-key` value, or its accessible label (exact for a string, searched for a RegExp). */
export type OptionChoice = string | { readonly label: string | RegExp };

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
   * @returns The number of matches.
   */
  count(): Promise<number>;
  /**
   * Checks whether the element is enabled.
   * @param options - Read timeout in milliseconds.
   * @returns `true` when the element is enabled.
   */
  isEnabled(options?: { timeout?: number }): Promise<boolean>;
  /**
   * Reads one attribute.
   * @param name - Attribute name.
   * @param options - Read timeout in milliseconds.
   * @returns The attribute value, or `null` when it is absent.
   */
  getAttribute(name: string, options?: { timeout?: number }): Promise<string | null>;
  /**
   * Reads the element text.
   * @param options - Read timeout in milliseconds.
   * @returns The text content, or `null` when there is none.
   */
  textContent(options?: { timeout?: number }): Promise<string | null>;
  /**
   * Clicks the element.
   * @param options - Action timeout in milliseconds.
   * @returns A promise that resolves after the click.
   */
  click(options?: { timeout?: number }): Promise<void>;
  /**
   * Runs a serialized function in the browser on every match.
   * @param pageFunction - Self-contained function that maps elements to entries.
   * @returns The entries the function produced.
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
 * @returns A promise that resolves once the listbox has closed.
 * @throws {@link PelenAssertionError} when the control or option is missing, disabled or does not respond in time.
 * @throws `RangeError` when a wait limit is invalid.
 *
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
 * @returns A promise that resolves once the selection matches.
 * @throws {@link PelenAssertionError} when the selection does not match in time.
 * @throws `RangeError` when a wait limit is invalid.
 *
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
 * @returns The options in display order, empty when the listbox has none.
 * @throws {@link PelenAssertionError} when the listbox does not open or close in time.
 * @throws `RangeError` when a wait limit is invalid.
 *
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
 *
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
 *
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
 *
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
 *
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
 *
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
```

### Step 5 (`implementer`): Update `src/testing/index.ts`

Replace the `@packageDocumentation` summary line:

```ts
/**
 * Framework-free Testing Kit with Scripted Providers, a Test Clock, Route assertions, fakes for chat, evals and telemetry, and Select Control Helpers.
 *
 * @packageDocumentation
 */
```

Append at the end of the file:

```ts

// Section: UI controls
export {
  chooseOption,
  chooseSelectValue,
  expectSelected,
  isSelectDisabled,
  listOptions,
  selectOptions,
  selectTrigger,
  selectedValue,
} from "./ui-controls.js";
export type {
  DomDocumentLike,
  DomElementLike,
  DomWindowLike,
  OptionChoice,
  PlaywrightLocatorLike,
  PlaywrightPageLike,
  SelectOptionEntry,
  SelectOptionNodeLike,
  SelectWaitOptions,
} from "./ui-controls.js";
```

### Step 6 (`implementer`): Turn the tests green

```bash
npm run build
npx vitest run --project node tests/testing/ui-controls.test.ts tests/testing/tsdoc-examples.test.ts
npx vitest run tests/boundaries.test.ts tests/public-api.test.ts
npm run typecheck
npm run lint
npm run docs:coverage -- --entry testing
rg -n "solid-js|@kobalte" src/testing/ui-controls.ts dist/testing
```

Expected:
- All tests, `typecheck`, `lint` and `docs:coverage` pass.
- `rg` prints nothing and exits 1.
- If a public API snapshot also fails, update it only when its diff contains just the new helpers and types.
- If a real Playwright or DOM type is not assignable, fix the structural interface. Do not add a cast to the test.

### Step 7: Commit

```bash
git add src/testing/ui-controls.ts src/testing/index.ts tests/testing/ui-controls.test.ts tests/public-api.test.ts
git commit -m "feat(testing): add zero-dependency Select control helpers"
```

Also add the snapshot file if Step 6 changed it.

---

## Task 2: jsdom, real `<Select>`, and runtime conformance tests

These tests cover code from Task 1, so they may pass on the first run. Step 4 proves that the key test can fail. If a test exposes a defect, `implementer` fixes `src/testing/ui-controls.ts`.

### Step 1 (`tester`): Create `tests/testing/ui-controls.dom.test.ts`

```ts
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PelenAssertionError,
  chooseSelectValue,
  isSelectDisabled,
  selectOptions,
  selectTrigger,
  selectedValue,
} from "../../src/testing/index.js";

const OPTIONS = '<option></option><option value="openai">OpenAI</option><option value="anthropic" selected> Anthropic </option>';

const trigger = (id: string, attributes = ""): string =>
  `<button id="${id}" type="button" role="combobox" ${attributes}>Choose</button>`;

const control = (id: string, options = OPTIONS, attributes = ""): string => `
  <div role="group" id="${id}-group">
    <div aria-hidden="true"><select tabindex="-1">${options}</select></div>
    ${trigger(id, attributes)}
  </div>`;

function mount(html: string): void {
  document.body.innerHTML = html;
}

function thrown(run: () => unknown): PelenAssertionError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PelenAssertionError);
    return error as PelenAssertionError;
  }
  throw new Error("expected a PelenAssertionError");
}

/** Runs a failing choice and checks that it changed nothing. */
function rejectedChoice(selector: string, value: string): PelenAssertionError {
  const onChange = vi.fn();
  const indexes = () => [...document.querySelectorAll("select")].map((select) => select.selectedIndex);
  const html = document.body.innerHTML;
  const before = indexes();
  document.addEventListener("change", onChange);
  const error = thrown(() => chooseSelectValue(window, selector, value));
  document.removeEventListener("change", onChange);
  expect(document.body.innerHTML).toBe(html);
  expect(indexes()).toEqual(before);
  expect(onChange).not.toHaveBeenCalled();
  return error;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("selectTrigger", () => {
  it("resolves the trigger directly and from a wrapper", () => {
    mount(control("provider"));
    const expected = document.getElementById("provider");
    expect(selectTrigger(document, "#provider")).toBe(expected);
    expect(selectTrigger(document, "#provider-group")).toBe(expected);
  });

  it("distinguishes a missing element from a missing combobox", () => {
    mount('<div id="empty"></div>');
    expect(thrown(() => selectTrigger(document, "#gone"))).toMatchObject({
      operator: "selectTrigger",
      expected: "#gone",
      actual: null,
    });
    expect(thrown(() => selectTrigger(document, "#empty"))).toMatchObject({
      operator: "selectTrigger",
      expected: '[role="combobox"]',
      actual: null,
    });
  });
});

describe("selectedValue and selectOptions", () => {
  it("reads raw group markup", () => {
    mount(control("provider"));
    expect(selectedValue(document, "#provider")).toBe("anthropic");
    expect(selectOptions(document, "#provider")).toEqual([
      { value: "openai", label: "OpenAI" },
      { value: "anthropic", label: "Anthropic" },
    ]);
  });

  it("reads custom wrapped markup", () => {
    mount(`
      <section data-select-size="md">
        <div><span>${trigger("provider")}</span></div>
        <span aria-hidden="true"><select>${OPTIONS}</select></span>
      </section>`);
    expect(selectedValue(document, "[data-select-size]")).toBe("anthropic");
  });

  it("prefers data-value, even when it is empty", () => {
    mount(control("provider", OPTIONS, 'data-value=""'));
    expect(selectedValue(document, "#provider")).toBe("");
  });

  it("prefers the aria-hidden select over another select in the same wrapper", () => {
    mount(`<div><select><option value="other">Other</option></select>${trigger("provider")}
      <div aria-hidden="true"><select>${OPTIONS}</select></div></div>`);
    expect(selectedValue(document, "#provider")).toBe("anthropic");
  });

  it("keeps adjacent Selects apart", () => {
    mount(`<form>${control("first")}${control("second", '<option value="dark">Dark</option>')}</form>`);
    expect(selectedValue(document, "#first")).toBe("anthropic");
    expect(selectedValue(document, "#second")).toBe("dark");
  });

  it("never borrows the native select of a neighbour", () => {
    mount(`<form>${control("first")}<div>${trigger("second")}</div></form>`);
    expect(thrown(() => selectedValue(document, "#second"))).toMatchObject({
      operator: "selectedValue",
      expected: "select",
      actual: null,
    });
    expect(thrown(() => selectOptions(document, "#second")).operator).toBe("selectOptions");
    expect(rejectedChoice("#second", "openai").operator).toBe("chooseSelectValue");
  });

  it("treats only a leading blank option as a placeholder", () => {
    mount(control("provider", '<option></option><option value="openai">OpenAI</option>'));
    expect(selectedValue(document, "#provider")).toBeNull();

    mount(control("provider", '<option value="">None</option><option value="openai">OpenAI</option>'));
    expect(selectedValue(document, "#provider")).toBe("");
    expect(selectOptions(document, "#provider")[0]).toEqual({ value: "", label: "None" });
  });

  it("returns null for a select without options", () => {
    mount(control("provider", ""));
    expect(selectedValue(document, "#provider")).toBeNull();
    expect(selectOptions(document, "#provider")).toEqual([]);
  });
});

describe("isSelectDisabled", () => {
  const button = trigger("provider");

  it.each([
    ["an enabled trigger", button, false],
    ["a disabled trigger", trigger("provider", "disabled"), true],
    ["aria-disabled=true", trigger("provider", 'aria-disabled="true"'), true],
    ["aria-disabled=false", trigger("provider", 'aria-disabled="false"'), false],
    ["an enabled fieldset", `<fieldset>${button}</fieldset>`, false],
    ["a disabled fieldset", `<fieldset disabled><div>${button}</div></fieldset>`, true],
    ["the first legend", `<fieldset disabled><legend><span>${button}</span></legend></fieldset>`, false],
    ["a second legend", `<fieldset disabled><legend>Title</legend><legend>${button}</legend></fieldset>`, true],
    ["content after a legend", `<fieldset disabled><legend>Title</legend>${button}</fieldset>`, true],
    [
      "a legend inside an outer disabled fieldset",
      `<fieldset disabled><div><fieldset disabled><legend>${button}</legend></fieldset></div></fieldset>`,
      true,
    ],
  ])("handles %s", (_name, html, expected) => {
    mount(html);
    expect(isSelectDisabled(document, "#provider")).toBe(expected);
  });
});

describe("chooseSelectValue", () => {
  it("selects the value and dispatches one bubbling change event", () => {
    mount(control("provider"));
    const seen: string[] = [];
    document.body.addEventListener("change", (event) => seen.push((event.target as HTMLSelectElement).value), {
      once: true,
    });
    chooseSelectValue(window, "#provider", "openai");
    expect(seen).toEqual(["openai"]);
    expect(selectedValue(document, "#provider")).toBe("openai");
  });

  it("selects a real empty option behind a blank placeholder", () => {
    mount(control("provider", '<option></option><option value="">None</option><option value="openai">OpenAI</option>'));
    chooseSelectValue(window, "#provider", "");
    expect(document.querySelector("select")?.selectedIndex).toBe(1);
    expect(selectedValue(document, "#provider")).toBe("");
  });

  it("rejects an unknown value and lists the available ones", () => {
    mount(control("provider"));
    expect(rejectedChoice("#provider", "gemini")).toMatchObject({
      operator: "chooseSelectValue",
      expected: "gemini",
      actual: ["openai", "anthropic"],
    });
  });

  it("does not accept the blank placeholder as a choice", () => {
    mount(control("provider"));
    expect(rejectedChoice("#provider", "").expected).toBe("");
  });

  it.each([
    ["trigger", control("provider", OPTIONS, "disabled"), "openai"],
    ["fieldset", `<fieldset disabled>${control("provider")}</fieldset>`, "openai"],
    ["option", control("provider", '<option></option><option value="old" disabled>Old</option>'), "old"],
  ])("rejects a disabled %s", (_name, html, value) => {
    mount(html);
    expect(rejectedChoice("#provider", value)).toMatchObject({
      operator: "chooseSelectValue",
      expected: "enabled",
      actual: "disabled",
    });
  });
});
```

### Step 2 (`tester`): Create `tests/ui/select-controls.test.tsx`

Read `src/ui/primitives/select.tsx` and one neighbouring test in `tests/ui/` first. Match their import paths and the real prop names.

```tsx
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PelenAssertionError,
  chooseSelectValue,
  isSelectDisabled,
  selectOptions,
  selectTrigger,
  selectedValue,
} from "../../src/testing/index.js";
import { Select } from "../../src/ui/index.js";

const FIELD = '[data-testid="provider"]';
const OPTIONS = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
];
const ENTRIES = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
];

afterEach(cleanup);

describe("Select Control Helpers with the real Select", () => {
  it("reads and changes a controlled Select", async () => {
    const onChange = vi.fn();
    const [value, setValue] = createSignal("openai");
    render(() => (
      <div data-testid="provider">
        <Select
          aria-label="Provider"
          options={OPTIONS}
          value={value()}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
      </div>
    ));

    expect(selectTrigger(document, FIELD).getAttribute("role")).toBe("combobox");
    expect(selectedValue(document, FIELD)).toBe("openai");
    expect(selectOptions(document, FIELD)).toEqual(ENTRIES);
    expect(isSelectDisabled(document, FIELD)).toBe(false);

    chooseSelectValue(window, FIELD, "anthropic");
    await waitFor(() => expect(selectedValue(document, FIELD)).toBe("anthropic"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("anthropic");
    expect(value()).toBe("anthropic");
  });

  it("reads and changes an uncontrolled Select", async () => {
    render(() => (
      <div data-testid="provider">
        <Select aria-label="Provider" options={OPTIONS} defaultValue="openai" />
      </div>
    ));
    expect(selectedValue(document, FIELD)).toBe("openai");
    chooseSelectValue(window, FIELD, "anthropic");
    await waitFor(() => expect(selectedValue(document, FIELD)).toBe("anthropic"));
    expect(selectTrigger(document, FIELD).textContent).toContain("Anthropic");
  });

  it("reports no selection for an empty Select", () => {
    render(() => (
      <div data-testid="provider">
        <Select aria-label="Provider" options={OPTIONS} />
      </div>
    ));
    expect(selectedValue(document, FIELD)).toBeNull();
    expect(selectOptions(document, FIELD)).toEqual(ENTRIES);
  });

  it("refuses to change a disabled Select", () => {
    const onChange = vi.fn();
    render(() => (
      <div data-testid="provider">
        <Select aria-label="Provider" options={OPTIONS} defaultValue="openai" disabled onChange={onChange} />
      </div>
    ));
    expect(isSelectDisabled(document, FIELD)).toBe(true);
    expect(() => chooseSelectValue(window, FIELD, "anthropic")).toThrow(PelenAssertionError);
    expect(selectedValue(document, FIELD)).toBe("openai");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("detects a Select inside a disabled fieldset", () => {
    render(() => (
      <fieldset disabled>
        <div data-testid="provider">
          <Select aria-label="Provider" options={OPTIONS} />
        </div>
      </fieldset>
    ));
    expect(isSelectDisabled(document, FIELD)).toBe(true);
  });

  it("keeps descriptions out of labels and still lists disabled options", () => {
    render(() => (
      <div data-testid="provider">
        <Select
          aria-label="Provider"
          options={[
            { value: "openai", label: "OpenAI", description: "Fast and general" },
            { value: "anthropic", label: "Anthropic", disabled: true },
          ]}
        />
      </div>
    ));
    expect(selectOptions(document, FIELD)).toEqual(ENTRIES);
  });
});
```

The jsdom suite covers a natively disabled `<option>`. Check whether the real Select marks its hidden `<option>` as disabled:
- **If it does:** add an assertion to the last test that `chooseSelectValue(window, FIELD, "anthropic")` throws `PelenAssertionError`.
- **If it does not:** report it as a known limit. The DOM helper cannot see that state, and `select.tsx` is out of scope for this PR.

### Step 3 (`tester`): Extend `tests/runtimes/conformance.ts`

Replace the import block (lines 1-18):

```ts
import {
  PelenAssertionError,
  PelenScriptError,
  chooseOption,
  collectStream,
  createTestRouter,
  expectRoutes,
  expectSelected,
  fail,
  formatTrace,
  recordingEvalStore,
  reply,
  runChatTurn,
  scriptedJudge,
  scriptedProvider,
  scriptedScorer,
  scriptedSystemProbe,
  selectedValue,
  systemSnapshot,
  testSessionStore,
} from "../../dist/testing/index.js";
import type { DomElementLike, PlaywrightLocatorLike, PlaywrightPageLike } from "../../dist/testing/index.js";
```

Insert after the `rejection` function (line 55):

```ts

/** A closed Select with one `openai` option, made of plain objects. */
function fakeSelectTrigger(initialValue: string): PlaywrightLocatorLike {
  let open = false;
  let value = initialValue;
  const unexpected = (): never => {
    throw new Error("unexpected locator call");
  };
  const fakeLocator = (overrides: Partial<PlaywrightLocatorLike>): PlaywrightLocatorLike => ({
    count: unexpected,
    isEnabled: unexpected,
    getAttribute: unexpected,
    textContent: unexpected,
    click: unexpected,
    evaluateAll: unexpected,
    locator: unexpected,
    getByRole: unexpected,
    page: () => page,
    ...overrides,
  });
  const listbox = fakeLocator({
    count: async () => (open ? 1 : 0),
    locator: (selector) =>
      fakeLocator({
        count: async () => (open && selector === '[role="option"][data-key="openai"]' ? 1 : 0),
        getAttribute: async () => null,
        click: async () => {
          value = "openai";
          open = false;
        },
      }),
  });
  const page: PlaywrightPageLike = { keyboard: { press: unexpected }, locator: () => listbox };
  return fakeLocator({
    count: async () => 1,
    isEnabled: async () => true,
    getAttribute: async (name) => {
      if (name === "data-value") return value;
      if (name === "aria-expanded") return String(open);
      return name === "aria-controls" && open ? "listbox" : null;
    },
    click: async () => {
      open = !open;
    },
  });
}

function fakeElement(overrides: Partial<DomElementLike> = {}): DomElementLike {
  return {
    parentElement: null,
    getAttribute: () => null,
    matches: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
    ...overrides,
  };
}
```

Insert before the closing `];` of `cases` (line 211):

```ts
  {
    name: "chooses a Select option through plain locator objects",
    async run() {
      const trigger = fakeSelectTrigger("anthropic");
      await chooseOption(trigger, "openai", { timeoutMs: 1_000, pollIntervalMs: 1 });
      await expectSelected(trigger, "openai", { timeoutMs: 0 });
    },
  },
  {
    name: "reports a Select mismatch as a PelenAssertionError",
    async run() {
      const error = await rejection(expectSelected(fakeSelectTrigger("anthropic"), /openai/, { timeoutMs: 0 }));
      check(error instanceof PelenAssertionError, `expected PelenAssertionError, got ${String(error)}`);
      check(error.operator === "expectSelected", `operator was ${error.operator}`);
      check(error.actual === "anthropic", `actual was ${String(error.actual)}`);
    },
  },
  {
    name: "reads the selected value from a hidden select without DOM globals",
    async run() {
      const hiddenSelect = Object.assign(fakeElement(), {
        selectedIndex: 1,
        options: [
          Object.assign(fakeElement({ textContent: "" }), { value: "" }),
          Object.assign(fakeElement({ textContent: "OpenAI" }), { value: "openai" }),
        ],
      });
      const group: DomElementLike = fakeElement({
        querySelector: (selector) => (selector === '[aria-hidden="true"] select' ? hiddenSelect : null),
        querySelectorAll: () => [trigger],
      });
      const trigger: DomElementLike = fakeElement({
        parentElement: group,
        getAttribute: (name) => (name === "role" ? "combobox" : null),
      });
      const doc = { querySelector: () => trigger };

      check(selectedValue(doc, "#provider") === "openai", "must read the selected native option");
      hiddenSelect.selectedIndex = 0;
      check(selectedValue(doc, "#provider") === null, "a blank placeholder must read as null");
    },
  },
```

### Step 4: Run, and prove the isolation test can fail

```bash
npx vitest run --project dom tests/testing/ui-controls.dom.test.ts
npx vitest run --project ui tests/ui/select-controls.test.tsx
npm run test:runtimes
npm run typecheck
npm run lint
```

Expected: all pass, with three more conformance cases under both Bun and Deno. If Bun or Deno is not installed, record that Runtime as `BLOCKED`.

Then temporarily change `.length > 1` to `.length > 99` in `findNativeSelect` and rerun the `dom` command. "never borrows the native select of a neighbour" must fail. Restore the line and confirm that the suite passes again.

### Step 5 (`implementer`): Full suite and commit

```bash
npm run test
git add tests/testing/ui-controls.dom.test.ts tests/ui/select-controls.test.tsx tests/runtimes/conformance.ts
git commit -m "test(testing): cover Select helpers in jsdom, the real Select and all runtimes"
```

Expected: the full suite passes. Also add `src/testing/ui-controls.ts` if a test led to a fix.

---

## Task 3: Skill, docs site, glossary, and regeneration

### Step 1 (`tester`): Record the docs gate before editing

```bash
npm run build && npm run docs:check
```

Record the output. A failure about the new exports is the red state. A pass means the gate does not require these docs, but they are still in scope.

### Step 2 (`implementer`): Update `skills/pelen-testing/SKILL.md`

Read the file first, then make four edits.

**Frontmatter `description`:** add this phrase to the existing trigger list, keeping its punctuation:

```text
driving or asserting Select controls in Playwright or DOM tests
```

**Core API:** add this subsection at the end of the section:

````markdown
### Select controls

Playwright helpers take the trigger locator:

```ts
import { chooseOption, expectSelected, listOptions, type PlaywrightPageLike } from "@pelen/kit/testing";

// A Playwright `Page` satisfies PlaywrightPageLike.
export async function pickProvider(page: PlaywrightPageLike): Promise<void> {
  const trigger = page.locator("#provider");
  console.log(await listOptions(trigger)); // [{ value, label }, ...]
  await chooseOption(trigger, "openai"); // by data-key, or { label: "OpenAI" }
  await expectSelected(trigger, "openai");
}
```

DOM helpers take a document or window and a selector for the trigger or a wrapper:

```ts
import { chooseSelectValue, isSelectDisabled, selectOptions, selectTrigger, selectedValue } from "@pelen/kit/testing";

const field = "#provider";
if (!isSelectDisabled(document, field)) chooseSelectValue(window, field, "openai");
console.log(selectTrigger(document, field), selectedValue(document, field), selectOptions(document, field));
```
````

**Composition rules:** add these bullets:

```markdown
- Use `chooseOption`, `expectSelected` and `listOptions` in Playwright tests. Use `selectTrigger`, `selectedValue`, `isSelectDisabled`, `selectOptions` and `chooseSelectValue` in jsdom, happy-dom or browser unit tests.
- Set Select wait limits with `timeoutMs` and `pollIntervalMs`. Playwright's `expect.timeout` does not apply to these helpers.
- `expectSelected` compares `data-value` when the trigger has it, otherwise the visible text. The error names which one it compared.
```

**Anti-patterns:** add these bullets:

```markdown
- Clicking a Select trigger before `chooseOption` or `listOptions`. They open the listbox themselves and reuse an open one.
- Setting the hidden `<select>` value by hand. `chooseSelectValue` also checks the disabled state and dispatches `change`.
- Using these helpers for multi-select or virtualized lists. They support single-value Selects with mounted options.
```

Then regenerate the embedded copy:

```bash
npm run skills:write
```

Expected: `src/skills/data.ts` changes only in the `pelen-testing` content.

### Step 3 (`implementer`): Add this section to `site/content/testing.md` before `## Runners`

````markdown
## Select controls

`@pelen/kit/testing` includes helpers for the kit's `Select` and similar single-value combobox controls. They import no test framework and throw a `PelenAssertionError` with `operator`, `expected` and `actual`.

### Playwright

Pass the locator of the `role="combobox"` trigger. A Playwright `Page` satisfies `PlaywrightPageLike`, so no cast is needed.

```ts
import { chooseOption, expectSelected, listOptions, type PlaywrightPageLike } from "@pelen/kit/testing";

export async function switchProvider(page: PlaywrightPageLike): Promise<void> {
  const trigger = page.locator("#provider");
  const options = await listOptions(trigger);
  console.log(options.map((option) => option.label));

  await chooseOption(trigger, "openai");
  await expectSelected(trigger, "openai");

  await chooseOption(trigger, { label: /anthropic/i }, { timeoutMs: 2_000 });
}
```

| Helper | What it does |
| --- | --- |
| `chooseOption` | Opens the listbox, clicks one option by `data-key` or label, and waits for the listbox to close |
| `expectSelected` | Waits until `data-value`, or the visible text without it, matches a string or RegExp |
| `listOptions` | Returns every option as `{ value, label }`, then closes the listbox with Escape |

Each call waits up to `timeoutMs` (5000 by default) and checks every `pollIntervalMs` (50 by default). Playwright's `expect.timeout` does not apply.

### DOM unit tests

Pass a document or window and a selector for the trigger or any wrapper around it. These helpers are synchronous and read the hidden native `<select>`.

```ts
import { chooseSelectValue, isSelectDisabled, selectOptions, selectedValue } from "@pelen/kit/testing";

console.log(selectOptions(document, "#provider"));
if (!isSelectDisabled(document, "#provider")) {
  chooseSelectValue(window, "#provider", "openai");
}
console.log(selectedValue(document, "#provider"));
```

| Helper | What it does |
| --- | --- |
| `selectTrigger` | Returns the `role="combobox"` element |
| `selectedValue` | Returns the selected value, or `null` when nothing is selected |
| `isSelectDisabled` | Checks the trigger and any ancestor `<fieldset disabled>` |
| `selectOptions` | Lists the options without the blank placeholder |
| `chooseSelectValue` | Selects a value and dispatches a bubbling `change` event |

Multi-select controls and virtualized option lists are not supported.
````

### Step 4 (`implementer`): Update `GLOSSARY.md` and `AGENTS.md`

In `GLOSSARY.md`, add this next to the other Testing Kit terms, using the field layout of its neighbours:

```markdown
### Select Control Helper

A framework-free function in `@pelen/kit/testing` that drives or inspects a single-value Select in a test. Playwright helpers (`chooseOption`, `expectSelected`, `listOptions`) work on a trigger locator. DOM helpers (`selectTrigger`, `selectedValue`, `isSelectDisabled`, `selectOptions`, `chooseSelectValue`) work on a document or window. Failures are `PelenAssertionError`s.
```

In the `@pelen/kit/testing` bullet of `AGENTS.md`, replace:

```text
seam fakes, `createTestRouter`, `runChatTurn`)
```

with:

```text
seam fakes, `createTestRouter`, `runChatTurn`, Select Control Helpers for Playwright and DOM tests)
```

### Step 5: Verify and commit

```bash
npm run build && npm run docs:check
npx vitest run tests/site tests/skills
npm run site:build
npm run guard:bundle -- --bundle site/dist
npm run lint
git diff -U0 origin/main | rg "^\+.*\x{2014}"
```

Expected: every gate passes. The last command prints nothing and exits 1, which means no added line contains the forbidden character. If a doc snippet fails to type-check, fix the snippet instead of exempting it.

Open the built testing page and check that both tables and code blocks render. Then commit:

```bash
git add skills/pelen-testing/SKILL.md src/skills/data.ts site/content/testing.md GLOSSARY.md AGENTS.md
git commit -m "docs(testing): document Select control helpers"
```

---

## Branch gate (orchestrator, after Task 3)

```bash
npm run verify:plan
npm run guard
npm run test
npm run verify:package
npm run verify:check
```

- `verify:plan` decides which matrix rows apply. Complete each one and record it in `demo/.verify/pr.md` before running `verify:check`.
- The spec expects no V2, V3 or V4 effect because rendered UI is unchanged. If the plan selects one of those rows anyway, run it or waive it with that reason.
- V7 (live provider, release, deploy) is not authorized.
