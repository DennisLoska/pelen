import { runInNewContext } from "node:vm";
import type { Locator, Page } from "@playwright/test";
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
    expectTypeOf<typeof globalThis & { document: Document; Event: typeof Event }>().toMatchTypeOf<DomWindowLike>();

    const resolve = (doc: Document) => selectTrigger(doc, "#provider");
    expectTypeOf(resolve).returns.toMatchTypeOf<Element>();
  });
});
