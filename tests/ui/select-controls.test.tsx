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
          ariaLabel="Provider"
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
        <Select ariaLabel="Provider" options={OPTIONS} defaultValue="openai" />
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
        <Select ariaLabel="Provider" options={OPTIONS} />
      </div>
    ));
    expect(selectedValue(document, FIELD)).toBeNull();
    expect(selectOptions(document, FIELD)).toEqual(ENTRIES);
  });

  it("refuses to change a disabled Select", () => {
    const onChange = vi.fn();
    render(() => (
      <div data-testid="provider">
        <Select ariaLabel="Provider" options={OPTIONS} defaultValue="openai" disabled onChange={onChange} />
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
          <Select ariaLabel="Provider" options={OPTIONS} />
        </div>
      </fieldset>
    ));
    expect(isSelectDisabled(document, FIELD)).toBe(true);
  });

  it("keeps descriptions out of labels and still lists disabled options", () => {
    render(() => (
      <div data-testid="provider">
        <Select
          ariaLabel="Provider"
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
