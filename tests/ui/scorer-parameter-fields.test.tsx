import { fireEvent, render, screen, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import type { EvalScorerParameter } from "../../src/eval/index.js";
import { ScorerInspector } from "../../src/ui/eval/scorer-inspector.js";
import { omitConfigKeys, ScorerParameterFields } from "../../src/ui/eval/scorer-parameter-fields.js";

const PARAMETERS: readonly EvalScorerParameter[] = [
  { key: "limit", type: "number", label: "Limit", default: 6, min: 1, max: 20, unit: "tasks" },
  { key: "tags", type: "boolean", label: "Check tags", default: true },
  { key: "prefix", type: "string", label: "Prefix", default: "" },
  { key: "urgent", type: "enum", label: "Urgent priority", default: "p0", options: [{ value: "p0" }, { value: "p1" }] },
  { key: "words", type: "string_list", label: "Vague words", default: ["stuff"] },
];

function setup(initial: Record<string, unknown> = {}) {
  const [config, setConfig] = createSignal(initial);
  const [disabled, setDisabled] = createSignal(false);
  const view = render(() => (
    <ScorerParameterFields parameters={PARAMETERS} config={config()} disabled={disabled()} onConfigChange={setConfig} />
  ));
  const cell = (key: string) => view.container.querySelector<HTMLElement>(`[data-scorer-parameter="${key}"]`)!;
  return { ...view, config, setConfig, setDisabled, cell };
}

describe("ScorerParameterFields", () => {
  it("shows defaults and stays accessible", async () => {
    const { container, cell } = setup();
    expect(screen.getByRole("group", { name: "Parameters" })).toBeInTheDocument();
    expect(screen.getByLabelText("Limit")).toHaveValue("6");
    expect(screen.getByRole("switch", { name: "Check tags" })).toBeChecked();
    expect(screen.getByLabelText("Vague words")).toHaveValue("stuff");
    expect(within(cell("limit")).getByText("Default")).toBeInTheDocument();
    expect(cell("limit")).toHaveTextContent("From 1 to 20 tasks.");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("keeps the input element and draft text while typing", async () => {
    const user = userEvent.setup();
    const { config } = setup({ customId: "x" });
    const input = screen.getByLabelText("Limit");
    await user.clear(input);
    await user.type(input, "1.");
    expect(screen.getByLabelText("Limit")).toBe(input);
    expect(input).toHaveValue("1.");
    expect(config()).toEqual({ customId: "x", limit: 1 });
    await user.type(input, "5");
    expect(config()).toEqual({ customId: "x", limit: 1.5 });
  });

  it("stores unparseable numbers as text and reports the problem", async () => {
    const { config } = setup();
    const input = screen.getByLabelText("Limit");
    await fireEvent.input(input, { target: { value: "abc" } });
    expect(config()).toEqual({ limit: "abc" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    const ids = input.getAttribute("aria-describedby")!.split(" ");
    expect(ids.map((id) => document.getElementById(id)?.textContent).join(" ")).toContain("Must be a number.");
  });

  it("keeps blank list lines while typing and stores trimmed items", async () => {
    const { config } = setup();
    const input = screen.getByLabelText("Vague words");
    await fireEvent.input(input, { target: { value: "thing\n" } });
    expect(input).toHaveValue("thing\n");
    expect(config()).toEqual({ words: ["thing"] });
  });

  it("edits switches and selects, and drops keys that return to the default", async () => {
    const user = userEvent.setup();
    const { config } = setup();
    await user.click(screen.getByRole("switch", { name: "Check tags" }));
    await user.click(screen.getByRole("combobox", { name: /Urgent priority/ }));
    await user.click(await screen.findByRole("option", { name: "p1" }));
    expect(config()).toEqual({ tags: false, urgent: "p1" });
    await user.click(screen.getByRole("switch", { name: "Check tags" }));
    expect(config()).toEqual({ urgent: "p1" });
  });

  it("follows outside edits and resets without touching other keys", async () => {
    const user = userEvent.setup();
    const { config, setConfig } = setup({ customId: "x", legacy: 1, limit: 9, prefix: "Do" });
    setConfig({ ...config(), limit: 12 });
    expect(screen.getByLabelText("Limit")).toHaveValue("12");
    await user.click(screen.getByRole("button", { name: "Reset Limit to default" }));
    expect(screen.getByLabelText("Limit")).toHaveValue("6");
    expect(screen.getByLabelText("Limit")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    expect(config()).toEqual({ customId: "x", legacy: 1 });
  });

  it("disables every control while the JSON is invalid", () => {
    const { setDisabled } = setup();
    setDisabled(true);
    expect(screen.getByLabelText("Limit")).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Check tags" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: /Urgent priority/ })).toBeDisabled();
    expect(screen.getByText(/Config JSON is invalid/)).toBeInTheDocument();
  });

  it("returns focus to switches and selects after a reset", async () => {
    const user = userEvent.setup();
    const { config, cell } = setup({ tags: false, urgent: "p1" });
    await user.click(screen.getByRole("button", { name: "Reset Check tags to default" }));
    expect(screen.getByRole("switch", { name: "Check tags" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Reset Urgent priority to default" }));
    expect(screen.getByRole("combobox", { name: /Urgent priority/ })).toHaveFocus();
    expect(within(cell("urgent")).getByText("Default")).toBeInTheDocument();
    expect(config()).toEqual({});
  });

  it("replaces a kept draft when an outside edit changes the value", async () => {
    const { config, setConfig } = setup();
    const input = screen.getByLabelText("Limit");
    await fireEvent.input(input, { target: { value: "1." } });
    expect(input).toHaveValue("1.");
    setConfig({ ...config(), limit: 7 });
    expect(input).toHaveValue("7");
    setConfig({ limit: "oops" });
    expect(input).toHaveValue("oops");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("treats an undefined value as unset", () => {
    const { cell } = setup({ limit: undefined });
    expect(screen.getByLabelText("Limit")).toHaveValue("6");
    expect(within(cell("limit")).getByText("Default")).toBeInTheDocument();
  });

  it("describes constraints and renders multiline text as a textarea", () => {
    const parameters: readonly EvalScorerParameter[] = [
      { key: "a", type: "number", label: "A", description: "Task cap.", default: 1, min: 1, max: 20, integer: true, unit: "tasks" },
      { key: "b", type: "number", label: "B", default: 1, min: 1 },
      { key: "c", type: "number", label: "C", default: 1, max: 20 },
      { key: "d", type: "number", label: "D", default: 1, integer: true },
      { key: "e", type: "string", label: "E", default: "", maxLength: 40, multiline: true },
      { key: "f", type: "string_list", label: "F", default: [], maxItems: 5 },
    ];
    render(() => (
      <ScorerParameterFields parameters={parameters} config={{}} disabled={false} onConfigChange={() => {}} />
    ));
    expect(screen.getByLabelText("A")).toHaveAccessibleDescription("Task cap. Whole number from 1 to 20 tasks.");
    expect(screen.getByLabelText("B")).toHaveAccessibleDescription("At least 1.");
    expect(screen.getByLabelText("C")).toHaveAccessibleDescription("At most 20.");
    expect(screen.getByLabelText("D")).toHaveAccessibleDescription("Whole number.");
    expect(screen.getByLabelText("E")).toHaveAccessibleDescription("Up to 40 characters.");
    expect(screen.getByLabelText("E").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("F")).toHaveAccessibleDescription("One item per line, up to 5.");
  });
});

describe("omitConfigKeys", () => {
  it("copies the config without the given keys", () => {
    const config = { customId: "x", limit: 1, words: [] };
    expect(omitConfigKeys(config, ["limit", "missing"])).toEqual({ customId: "x", words: [] });
    expect(config).toEqual({ customId: "x", limit: 1, words: [] });
  });
});

describe("ScorerInspector", () => {
  it("explains rules, notes and the collapsed source excerpt", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ScorerInspector
        descriptor={{
          id: "q", name: "Quality", description: "Grades capture.", parameters: [], notes: "Written by QA.",
          rules: [
            { key: "a", label: "Has tasks", weight: 3, required: true, description: "At least one." },
            { key: "b", label: "Clear titles", weight: 1, required: false },
          ],
          source: { code: "const hidden = 1;", language: "ts" },
        }}
      />
    ));
    const region = screen.getByRole("region", { name: "How this scorer grades" });
    const rows = within(region).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/Has tasks.*Required.*75%.*At least one\./);
    expect(rows[1]).toHaveTextContent(/Clear titles.*25%/);
    expect(region).toHaveTextContent("Rules are defined in your server code. Parameters below can be changed here.");
    expect(region).toHaveTextContent("Written by QA.");
    expect(region).not.toHaveTextContent("const hidden");
    await user.click(within(region).getByRole("button", { name: "Source excerpt (provided by the author)" }));
    expect(region).toHaveTextContent("const hidden = 1;");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("points undescribed functions at defineCustomScorer", () => {
    render(() => <ScorerInspector descriptor={{ id: "plain", name: "plain", rules: [], parameters: [] }} />);
    expect(screen.getByRole("region")).toHaveTextContent(/plain function.*defineCustomScorer/);
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});
