import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal, Show } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import {
  Combobox,
  type ComboboxOption,
} from "../../src/ui/primitives/combobox.js";

const SAMPLE_OPTIONS: ComboboxOption[] = [
  { value: "anthropic", label: "Anthropic" },
  { value: "openai", label: "OpenAI" },
  { value: "google", label: "Google Gemini" },
];

describe("Combobox", () => {
  it("renders visible label with labelClass, placeholder, id, data-testid, aria-describedby, and aria-label fallback", () => {
    const { unmount } = render(() => (
      <div>
        <span id="provider-help">Choose a model provider</span>
        <Combobox
          id="provider-combo"
          data-testid="provider-combobox"
          label="Provider"
          labelClass="text-xs text-muted-foreground"
          placeholder="Search providers..."
          aria-describedby="provider-help"
          options={SAMPLE_OPTIONS}
        />
        <Combobox
          aria-label="Fallback model selector"
          placeholder="Pick model"
          options={SAMPLE_OPTIONS}
        />
      </div>
    ));

    const labelEl = screen.getByText("Provider");
    expect(labelEl).toBeInTheDocument();
    expect(labelEl).toHaveClass("text-xs", "text-muted-foreground");

    const input = screen.getByRole("combobox", { name: "Provider" });
    expect(input).toHaveAttribute("placeholder", "Search providers...");
    expect(input).toHaveAttribute("id", "provider-combo");
    expect(input).toHaveAttribute("aria-describedby", "provider-help");
    expect(screen.getByTestId("provider-combobox")).toBeInTheDocument();

    const fallbackInput = screen.getByRole("combobox", { name: "Fallback model selector" });
    expect(fallbackInput).toBeInTheDocument();
    expect(fallbackInput).toHaveAttribute("placeholder", "Pick model");
    unmount();
  });

  it("displays controlled value label, filters options with contains matching, and emits string value on selection", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal("anthropic");

    const { unmount } = render(() => (
      <Combobox
        label="Provider"
        placeholder="Search providers..."
        options={SAMPLE_OPTIONS}
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    ));

    const input = screen.getByRole("combobox", { name: "Provider" });
    expect(input).toHaveValue("Anthropic");

    await user.clear(input);
    await user.type(input, "emi");

    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Google Gemini" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Anthropic" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "OpenAI" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: "Google Gemini" }));
    expect(onChange).toHaveBeenCalledWith("google");
    expect(input).toHaveValue("Google Gemini");

    setValue("openai");
    await waitFor(() => expect(input).toHaveValue("OpenAI"));
    unmount();
  });

  it("supports uncontrolled defaultValue and updates on selection", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { unmount } = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
        defaultValue="openai"
        onChange={onChange}
      />
    ));

    const input = screen.getByRole("combobox", { name: "Provider" });
    expect(input).toHaveValue("OpenAI");

    await user.clear(input);
    await user.click(await screen.findByRole("option", { name: "Anthropic" }));
    expect(onChange).toHaveBeenCalledWith("anthropic");
    expect(input).toHaveValue("Anthropic");
    unmount();
  });

  it("respects option-level disabled and root disabled state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { unmount } = render(() => (
      <div>
        <Combobox
          label="Active selector"
          options={[
            { value: "enabled", label: "Enabled Option" },
            { value: "blocked", label: "Blocked Option", disabled: true },
          ]}
          onChange={onChange}
        />
        <Combobox
          label="Disabled selector"
          disabled
          options={SAMPLE_OPTIONS}
        />
      </div>
    ));

    const disabledRoot = screen.getByRole("combobox", { name: "Disabled selector" });
    expect(disabledRoot).toBeDisabled();

    const activeTrigger = screen.getByRole("button", { name: "Show Active selector options" });
    await user.click(activeTrigger);
    const blockedOption = await screen.findByRole("option", { name: "Blocked Option" });
    expect(blockedOption).toHaveAttribute("aria-disabled", "true");
    await user.click(blockedOption);
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole("option", { name: "Enabled Option" }));
    expect(onChange).toHaveBeenCalledWith("enabled");
    unmount();
  });

  it("renders default and custom emptyText when filtering matches zero options", async () => {
    const user = userEvent.setup();

    const first = render(() => (
      <Combobox
        label="Default empty"
        options={SAMPLE_OPTIONS}
      />
    ));

    const firstInput = screen.getByRole("combobox", { name: "Default empty" });
    await user.type(firstInput, "zzzzz");
    expect(await screen.findByText("No matching options.")).toBeInTheDocument();
    first.unmount();

    const second = render(() => (
      <Combobox
        label="Custom empty"
        emptyText="Nothing found here."
        options={SAMPLE_OPTIONS}
      />
    ));

    const secondInput = screen.getByRole("combobox", { name: "Custom empty" });
    await user.type(secondInput, "zzzzz");
    expect(await screen.findByText("Nothing found here.")).toBeInTheDocument();
    second.unmount();
  });

  it("supports controlled open, defaultOpen, and invokes onOpenChange", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const [open, setOpen] = createSignal(false);

    const controlled = render(() => (
      <Combobox
        label="Controlled open"
        options={SAMPLE_OPTIONS}
        open={open()}
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
      />
    ));

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    setOpen(true);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();

    const input = screen.getByRole("combobox", { name: "Controlled open" });
    await user.click(input);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    controlled.unmount();

    const uncontrolled = render(() => (
      <Combobox
        label="Default open"
        defaultOpen
        options={SAMPLE_OPTIONS}
      />
    ));
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    uncontrolled.unmount();
  });

  it("renders option description and icon when provided", async () => {
    const user = userEvent.setup();
    const { unmount } = render(() => (
      <Combobox
        label="Rich options"
        options={[
          {
            value: "fast",
            label: "Fast Model",
            description: "Low latency inference",
            icon: <span data-testid="fast-icon">*</span>,
          },
          {
            value: "deep",
            label: "Deep Model",
            description: "Higher reasoning budget",
          },
        ]}
      />
    ));

    const trigger = screen.getByRole("button", { name: "Show Rich options options" });
    await user.click(trigger);

    expect(await screen.findByText("Low latency inference")).toBeInTheDocument();
    expect(screen.getByText("Higher reasoning budget")).toBeInTheDocument();
    expect(screen.getByTestId("fast-icon")).toBeInTheDocument();
    unmount();
  });

  it("applies responsive 44px mobile touch targets and viewport-safe popup width clamping", async () => {
    const { unmount } = render(() => (
      <Combobox
        label="Responsive combo"
        data-testid="responsive-combo"
        defaultOpen
        options={SAMPLE_OPTIONS}
      />
    ));

    const input = screen.getByRole("combobox", { name: "Responsive combo" });
    const control = input.parentElement;
    expect(control).not.toBeNull();
    expect(control).toHaveClass("min-h-11", "md:min-h-0");

    const trigger = screen.getByRole("button", { name: /Responsive combo/i });
    expect(trigger).toHaveClass("min-h-11", "md:min-h-0");

    const listbox = await screen.findByRole("listbox");
    const content = listbox.parentElement;
    expect(content).not.toBeNull();
    expect(content).toHaveClass("max-w-[calc(100vw-1rem)]");

    const option = screen.getByRole("option", { name: "Anthropic" });
    expect(option).toHaveClass("min-h-11", "md:min-h-0");
    unmount();
  });

  it("passes axe accessibility checks when closed and open with visible label or aria-label", async () => {
    const labeledClosed = render(() => (
      <Combobox
        label="Model"
        placeholder="Choose a model"
        options={SAMPLE_OPTIONS}
      />
    ));
    expect(await axe(labeledClosed.container)).toHaveNoViolations();
    labeledClosed.unmount();

    const labeledOpen = render(() => (
      <Combobox
        label="Model"
        defaultOpen
        options={SAMPLE_OPTIONS}
      />
    ));
    await screen.findByRole("listbox");
    expect(await axe(labeledOpen.container)).toHaveNoViolations();
    labeledOpen.unmount();

    const ariaLabeled = render(() => (
      <Combobox
        aria-label="Model selector"
        defaultOpen
        options={SAMPLE_OPTIONS}
      />
    ));
    await screen.findByRole("listbox");
    expect(await axe(ariaLabeled.container)).toHaveNoViolations();
    ariaLabeled.unmount();

    const ariaLabeledClosed = render(() => (
      <Combobox
        aria-label="Model selector"
        options={SAMPLE_OPTIONS}
      />
    ));
    expect(await axe(ariaLabeledClosed.container)).toHaveNoViolations();
    ariaLabeledClosed.unmount();
  });

  it("keeps selection intact and closes popup when re-selecting active option via click or Enter in controlled and uncontrolled modes", async () => {
    const user = userEvent.setup();
    const controlledOnChange = vi.fn();
    const [value, setValue] = createSignal("anthropic");

    const controlled = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
        value={value()}
        onChange={(next) => {
          controlledOnChange(next);
          setValue(next);
        }}
      />
    ));

    const controlledInput = screen.getByRole("combobox", { name: "Provider" });
    const controlledTrigger = screen.getByRole("button", { name: "Show Provider options" });
    expect(controlledInput).toHaveValue("Anthropic");

    await user.click(controlledTrigger);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Anthropic" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(controlledInput).toHaveValue("Anthropic");
    expect(value()).toBe("anthropic");

    await user.click(controlledTrigger);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(controlledInput).toHaveValue("Anthropic");
    expect(value()).toBe("anthropic");
    controlled.unmount();

    const uncontrolledOnChange = vi.fn();
    const uncontrolled = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
        defaultValue="anthropic"
        onChange={uncontrolledOnChange}
      />
    ));

    const uncontrolledInput = screen.getByRole("combobox", { name: "Provider" });
    const uncontrolledTrigger = screen.getByRole("button", { name: "Show Provider options" });
    expect(uncontrolledInput).toHaveValue("Anthropic");

    await user.click(uncontrolledTrigger);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Anthropic" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("option", { name: "Anthropic" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(uncontrolledInput).toHaveValue("Anthropic");

    await user.click(uncontrolledTrigger);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Anthropic" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(uncontrolledInput).toHaveValue("Anthropic");
    uncontrolled.unmount();
  });

  it("shows all options when clicking chevron trigger on a pre-selected combobox without clearing the input", async () => {
    const user = userEvent.setup();
    const [value, setValue] = createSignal("anthropic");

    const controlled = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
        value={value()}
        onChange={setValue}
      />
    ));

    const controlledInput = screen.getByRole("combobox", { name: "Provider" });
    expect(controlledInput).toHaveValue("Anthropic");

    const controlledTrigger = screen.getByRole("button", { name: "Show Provider options" });
    await user.click(controlledTrigger);

    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Anthropic" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "OpenAI" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Google Gemini" })).toBeInTheDocument();
    controlled.unmount();

    const uncontrolled = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
        defaultValue="anthropic"
      />
    ));

    const uncontrolledInput = screen.getByRole("combobox", { name: "Provider" });
    expect(uncontrolledInput).toHaveValue("Anthropic");

    const uncontrolledTrigger = screen.getByRole("button", { name: "Show Provider options" });
    await user.click(uncontrolledTrigger);

    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Anthropic" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "OpenAI" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Google Gemini" })).toBeInTheDocument();
    uncontrolled.unmount();
  });

  it("sets field-specific accessible names on the trigger button for label, aria-label, and unlabeled comboboxes", () => {
    const withLabel = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
      />
    ));
    const labeledTrigger = screen.getByRole("button", { name: "Show Provider options" });
    expect(labeledTrigger).toHaveAccessibleName("Show Provider options");
    withLabel.unmount();

    const withAriaLabel = render(() => (
      <Combobox
        aria-label="Model"
        options={SAMPLE_OPTIONS}
      />
    ));
    const ariaLabeledTrigger = screen.getByRole("button", { name: "Show Model options" });
    expect(ariaLabeledTrigger).toHaveAccessibleName("Show Model options");
    withAriaLabel.unmount();

    const unlabeled = render(() => (
      <Combobox options={SAMPLE_OPTIONS} />
    ));
    const fallbackTrigger = screen.getByRole("button", { name: "Toggle options" });
    expect(fallbackTrigger).toHaveAccessibleName("Toggle options");
    unlabeled.unmount();
  });

  it("resets controlled input immediately before blur when clearing input and re-selecting active option via click or Enter", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal("anthropic");

    const { unmount } = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    ));

    const input = screen.getByRole("combobox", { name: "Provider" });
    expect(input).toHaveValue("Anthropic");

    await user.clear(input);
    expect(input).toHaveValue("");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: "Anthropic" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(input).toHaveFocus();
    expect(input).toHaveValue("Anthropic");
    expect(value()).toBe("anthropic");
    expect(onChange).toHaveBeenCalledWith("anthropic");

    await user.clear(input);
    expect(input).toHaveValue("");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(input).toHaveFocus();
    expect(input).toHaveValue("Anthropic");
    expect(value()).toBe("anthropic");
    unmount();
  });

  it("resets controlled input immediately before blur when typing a partial query and re-selecting active option via click or Enter", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal("anthropic");

    const { unmount } = render(() => (
      <Combobox
        label="Provider"
        options={SAMPLE_OPTIONS}
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    ));

    const input = screen.getByRole("combobox", { name: "Provider" });
    expect(input).toHaveValue("Anthropic");

    await user.clear(input);
    await user.type(input, "an");
    expect(input).toHaveValue("an");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: "Anthropic" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(input).toHaveFocus();
    expect(input).toHaveValue("Anthropic");
    expect(value()).toBe("anthropic");
    expect(onChange).toHaveBeenCalledWith("anthropic");

    await user.clear(input);
    await user.type(input, "an");
    expect(input).toHaveValue("an");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(input).toHaveFocus();
    expect(input).toHaveValue("Anthropic");
    expect(value()).toBe("anthropic");
    unmount();
  });

  it("does not throw or leave controlled open stuck when onChange synchronously unmounts a keyed Show parent", async () => {
    const user = userEvent.setup();
    const saved: string[] = [];
    const onOpenChange = vi.fn();
    const [editing, setEditing] = createSignal<{ provider: string } | undefined>({
      provider: "anthropic",
    });
    const [open, setOpen] = createSignal(false);
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error ?? event.message);
    };
    window.addEventListener("error", onError);

    const { unmount } = render(() => (
      <Show when={editing()}>
        {(row) => (
          <Combobox
            label="Provider"
            options={SAMPLE_OPTIONS}
            value={row().provider}
            open={open()}
            onOpenChange={(next) => {
              onOpenChange(next);
              setOpen(next);
            }}
            onChange={(next) => {
              saved.push(next);
              setEditing(undefined);
            }}
          />
        )}
      </Show>
    ));

    try {
      await user.click(screen.getByRole("button", { name: "Show Provider options" }));
      expect(await screen.findByRole("listbox")).toBeInTheDocument();
      expect(open()).toBe(true);

      await user.click(screen.getByRole("option", { name: "OpenAI" }));

      expect(errors).toEqual([]);
      expect(saved).toEqual(["openai"]);
      expect(screen.queryByRole("combobox", { name: "Provider" })).not.toBeInTheDocument();
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(open()).toBe(false);
    } finally {
      window.removeEventListener("error", onError);
      unmount();
    }
  });
});
