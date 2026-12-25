import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import { RangeInput, Slider } from "../../src/ui/primitives/slider.js";

function setupTrackPointerGeometry(track: HTMLElement): void {
  const capturedPointers = new Set<number>();
  Object.defineProperties(track, {
    getBoundingClientRect: {
      value: () => ({
        left: 0,
        right: 100,
        top: 0,
        bottom: 8,
        width: 100,
        height: 8,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    },
    setPointerCapture: {
      value: (pointerId: number) => {
        capturedPointers.add(pointerId);
      },
    },
    hasPointerCapture: {
      value: (pointerId: number) => capturedPointers.has(pointerId),
    },
    releasePointerCapture: {
      value: (pointerId: number) => {
        capturedPointers.delete(pointerId);
      },
    },
  });
}

describe("Slider", () => {
  it("renders single-thumb slider with slider role and aria value attributes", () => {
    const { unmount } = render(() => (
      <Slider
        label="Temperature"
        defaultValue={[40]}
        min={0}
        max={100}
        step={5}
      />
    ));

    const slider = screen.getByRole("slider");
    expect(slider).toBeInTheDocument();
    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "100");
    expect(slider).toHaveAttribute("aria-valuenow", "40");
    unmount();
  });

  it("supports controlled value and onChange on ArrowRight and ArrowLeft", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal<number[]>([50]);

    const { unmount } = render(() => (
      <Slider
        label="Max tokens"
        min={0}
        max={100}
        step={5}
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    ));

    const slider = screen.getByRole("slider");
    expect(slider).toHaveAttribute("aria-valuenow", "50");

    slider.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([55]));
    expect(slider).toHaveAttribute("aria-valuenow", "55");

    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([50]));
    expect(slider).toHaveAttribute("aria-valuenow", "50");

    setValue([75]);
    await waitFor(() => expect(slider).toHaveAttribute("aria-valuenow", "75"));
    unmount();
  });

  it("renders two slider thumbs in multi-thumb range mode", () => {
    const { unmount } = render(() => (
      <Slider
        label="Price range"
        min={0}
        max={100}
        value={[20, 80]}
      />
    ));

    const thumbs = screen.getAllByRole("slider");
    expect(thumbs).toHaveLength(2);
    expect(thumbs[0]).toHaveAttribute("aria-valuenow", "20");
    expect(thumbs[1]).toHaveAttribute("aria-valuenow", "80");
    unmount();
  });

  it("renders label, default formatted value, and custom formatValue when showValue is true", () => {
    const { unmount } = render(() => (
      <div>
        <Slider
          label="Opacity"
          defaultValue={[40]}
          showValue
        />
        <Slider
          label="Budget"
          defaultValue={[20, 80]}
          showValue
          formatValue={(values) => `$${values[0]} - $${values[1]}`}
        />
      </div>
    ));

    expect(screen.getByText("Opacity")).toBeInTheDocument();
    expect(screen.getByText("40")).toBeInTheDocument();
    expect(screen.getByText("Budget")).toBeInTheDocument();
    expect(screen.getByText("$20 - $80")).toBeInTheDocument();
    unmount();
  });

  it("supports disabled, aria-label, data-testid, id, name, and class", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { unmount } = render(() => (
      <div>
        <Slider
          id="volume-slider"
          name="volume"
          data-testid="volume-root"
          class="custom-slider"
          aria-label="Volume"
          defaultValue={[30]}
          disabled
          onChange={onChange}
        />
      </div>
    ));

    const root = screen.getByTestId("volume-root");
    expect(root).toHaveAttribute("id", "volume-slider");
    expect(root).toHaveClass("custom-slider");

    const slider = screen.getByRole("slider", { name: "Volume" });
    expect(slider).toBeDisabled();
    expect(slider).toHaveAttribute("name", "volume");

    slider.focus();
    await user.keyboard("{ArrowRight}");
    expect(onChange).not.toHaveBeenCalled();
    unmount();
  });

  it("passes axe accessibility checks for single-thumb and dual-thumb sliders", async () => {
    const single = render(() => (
      <Slider
        label="Confidence threshold"
        defaultValue={[60]}
        min={0}
        max={100}
        showValue
      />
    ));
    expect(await axe(single.container)).toHaveNoViolations();
    single.unmount();

    const dual = render(() => (
      <Slider
        label="Token window"
        value={[20, 80]}
        min={0}
        max={100}
        showValue
        formatValue={(values) => `${values[0]} to ${values[1]}`}
      />
    ));
    expect(await axe(dual.container)).toHaveNoViolations();
    dual.unmount();
  });

  it("applies indexed aria-label on multi-thumb sliders without visible label and formats default range values", async () => {
    const { container, unmount } = render(() => (
      <Slider
        aria-label="Window"
        defaultValue={[20, 80]}
        min={0}
        max={100}
        showValue
      />
    ));

    const thumbs = screen.getAllByRole("slider");
    expect(thumbs).toHaveLength(2);
    expect(thumbs[0]).toHaveAccessibleName("Window 1");
    expect(thumbs[1]).toHaveAccessibleName("Window 2");
    expect(screen.getByText("20 - 80")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });

  it("focuses the slider input after pointer interaction on the track so ArrowRight updates value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal<number[]>([40]);

    const { container, unmount } = render(() => (
      <Slider
        label="Volume"
        min={0}
        max={100}
        step={5}
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    ));

    const slider = screen.getByRole("slider");
    const track = slider.parentElement?.parentElement as HTMLElement;
    expect(track).toBeInstanceOf(HTMLDivElement);
    setupTrackPointerGeometry(track);

    expect(document.activeElement).not.toBe(slider);

    fireEvent.pointerDown(track, { clientX: 60, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: 60, pointerId: 1 });

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([60]));
    expect(document.activeElement).toBe(slider);

    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([65]));
    expect(slider).toHaveAttribute("aria-valuenow", "65");
    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });

  it("focuses the active thumb input after track pointer interaction on a multi-thumb slider", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal<number[]>([20, 80]);

    const { container, unmount } = render(() => (
      <Slider
        label="Price range"
        min={0}
        max={100}
        step={5}
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    ));

    const thumbs = screen.getAllByRole("slider");
    const track = thumbs[0]!.parentElement?.parentElement as HTMLElement;
    setupTrackPointerGeometry(track);

    thumbs[0]!.focus();
    expect(document.activeElement).toBe(thumbs[0]);

    fireEvent.pointerDown(track, { clientX: 70, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: 70, pointerId: 1 });

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([20, 70]));
    expect(document.activeElement).toBe(thumbs[1]);

    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([20, 75]));
    expect(thumbs[1]).toHaveAttribute("aria-valuenow", "75");
    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });

  it("does not focus the slider input on disabled track pointer interaction", () => {
    const onChange = vi.fn();

    const { unmount } = render(() => (
      <Slider
        aria-label="Disabled volume"
        defaultValue={[40]}
        disabled
        onChange={onChange}
      />
    ));

    const slider = screen.getByRole("slider");
    const track = slider.parentElement?.parentElement as HTMLElement;
    setupTrackPointerGeometry(track);

    fireEvent.pointerDown(track, { clientX: 60, pointerId: 1 });
    fireEvent.pointerUp(track, { clientX: 60, pointerId: 1 });

    expect(document.activeElement).not.toBe(slider);
    expect(onChange).not.toHaveBeenCalled();
    unmount();
  });
});

describe("RangeInput", () => {
  it("applies min, max, and step before value on mount and reactive updates", async () => {
    const [max, setMax] = createSignal(500);
    const [val, setVal] = createSignal(350);

    const { unmount } = render(() => (
      <RangeInput
        aria-label="Context length"
        data-testid="range-input"
        min={0}
        max={max()}
        step={10}
        value={val()}
      />
    ));

    const input = screen.getByTestId("range-input") as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveAttribute("type", "range");
    expect(input.min).toBe("0");
    expect(input.max).toBe("500");
    expect(input.step).toBe("10");
    expect(input.value).toBe("350");

    setMax(1000);
    setVal(750);
    await waitFor(() => {
      expect(input.max).toBe("1000");
      expect(input.value).toBe("750");
    });
    unmount();
  });

  it("forwards callback ref, disabled, invalid, aria-label, data-testid, and onInput", () => {
    let refEl: HTMLInputElement | undefined;
    const onInput = vi.fn();

    const { unmount } = render(() => (
      <div>
        <RangeInput
          ref={(el) => {
            refEl = el;
          }}
          aria-label="Rate limit"
          data-testid="range-enabled"
          min={0}
          max={100}
          value={25}
          onInput={onInput}
        />
        <RangeInput
          aria-label="Disabled limit"
          data-testid="range-disabled"
          invalid
          disabled
        />
      </div>
    ));

    const enabled = screen.getByTestId("range-enabled") as HTMLInputElement;
    expect(refEl).toBe(enabled);
    expect(enabled).toHaveAttribute("aria-label", "Rate limit");

    fireEvent.input(enabled, { target: { value: "60" } });
    expect(onInput).toHaveBeenCalledTimes(1);

    const disabled = screen.getByTestId("range-disabled");
    expect(disabled).toHaveAttribute("aria-invalid", "true");
    expect(disabled).toBeDisabled();
    unmount();
  });

  it("passes axe accessibility checks", async () => {
    const { container, unmount } = render(() => (
      <div>
        <RangeInput aria-label="Opacity" min={0} max={100} value={50} />
        <RangeInput aria-label="Threshold" min={0} max={100} value={80} invalid />
      </div>
    ));
    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });
});
