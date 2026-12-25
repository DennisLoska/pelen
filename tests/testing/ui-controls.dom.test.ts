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
