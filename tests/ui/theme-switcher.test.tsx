import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { initTheme, PALETTES, THEMES } from "../../src/themes/index.js";
import { ThemeSwitcher } from "../../src/ui/index.js";
import { beforeEach, describe, expect, it } from "vitest";

const normalizedColor = (color: string): string => {
  const hex = color.slice(1);
  const values = hex.match(/.{2}/g)?.map((part) => Number.parseInt(part, 16)) ?? [];
  return `rgb(${values.join(", ")})`;
};

const findScrollWrapper = (el: HTMLElement, maxHeightClass: string): HTMLElement | null => {
  let current: HTMLElement | null = el;
  while (current && current !== document.body) {
    if (
      current.classList.contains(maxHeightClass) &&
      current.classList.contains("overflow-y-auto")
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
};

describe("ThemeSwitcher", () => {
  beforeEach(() => {
    initTheme();
  });

  it("renders desktop and mobile triggers", () => {
    render(() => <ThemeSwitcher />);
    expect(screen.getByRole("button", { name: "Change theme" })).toHaveClass(
      "hidden",
      "md:inline-flex",
    );
    expect(document.querySelector("button.md\\:hidden")).toBeInTheDocument();
  });

  it("opens the theme radiogroup with all choices and matching swatches", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    await user.click(screen.getByRole("button", { name: "Change theme" }));
    const group = await screen.findByRole("radiogroup", { name: "Theme" });
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(THEMES.length + 1);
    expect(screen.getByRole("radio", { name: "System" })).toBeInTheDocument();
    for (const theme of THEMES) {
      const radio = screen.getByRole("radio", { name: theme.label });
      expect(radio).toBeInTheDocument();
      const swatches = radio.querySelectorAll("span");
      expect(swatches).toHaveLength(3);
      theme.swatches.forEach((swatch, index) => {
        expect(swatches[index]).toHaveStyle({ backgroundColor: normalizedColor(swatch) });
      });
    }

    const system = screen.getByRole("radio", { name: "System" });
    const systemSwatches = system.querySelectorAll("span");
    const expectedSystemSwatches = [
      PALETTES["matte-black"].colors.background,
      PALETTES.light.colors.background,
      PALETTES["matte-black"].colors.primary,
    ];
    expect(systemSwatches).toHaveLength(3);
    expectedSystemSwatches.forEach((color, index) => {
      expect(systemSwatches[index]).toHaveStyle({ backgroundColor: normalizedColor(color) });
    });
    expect(group).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("applies and persists a selected theme", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    await user.click(screen.getByRole("button", { name: "Change theme" }));
    const rosePine = await screen.findByRole("radio", { name: "Rosé Pine" });
    await user.click(rosePine);
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
    expect(localStorage.getItem("pelen-theme")).toBe("rose-pine");
    expect(rosePine).toHaveAttribute("aria-checked", "true");
  });

  it("applies Light from the mobile sheet", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    const mobileTrigger = document.querySelector<HTMLButtonElement>("button.md\\:hidden");
    expect(mobileTrigger).not.toBeNull();
    await user.click(mobileTrigger!);
    await user.click(await screen.findByRole("radio", { name: "Light" }));
    await waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe("light"),
    );
  });

  it("supports align='start' and switching back to system theme", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher align="start" />);
    await user.click(screen.getByRole("button", { name: "Change theme" }));
    await user.click(await screen.findByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    await user.click(screen.getByRole("radio", { name: "System" }));
    expect(localStorage.getItem("pelen-theme")).toBe("system");
    expect(screen.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
  });

  it("supports WAI-ARIA radiogroup roving tabIndex and keyboard navigation", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    await user.click(screen.getByRole("button", { name: "Change theme" }));

    const lastTheme = THEMES[THEMES.length - 1]!;
    const secondLastTheme = THEMES[THEMES.length - 2]!;

    const system = await screen.findByRole("radio", { name: "System" });
    const tokyoNight = screen.getByRole("radio", { name: "Tokyo Night" });
    const rosePine = screen.getByRole("radio", { name: "Rosé Pine" });
    const lastOption = screen.getByRole("radio", { name: lastTheme.label });
    const secondLastOption = screen.getByRole("radio", { name: secondLastTheme.label });

    expect(system).toHaveAttribute("tabindex", "0");
    expect(tokyoNight).toHaveAttribute("tabindex", "-1");
    expect(rosePine).toHaveAttribute("tabindex", "-1");
    expect(lastOption).toHaveAttribute("tabindex", "-1");
    expect(secondLastOption).toHaveAttribute("tabindex", "-1");

    system.focus();
    await user.keyboard("{ArrowDown}");
    expect(tokyoNight).toHaveFocus();
    expect(tokyoNight).toHaveAttribute("aria-checked", "true");
    expect(tokyoNight).toHaveAttribute("tabindex", "0");
    expect(system).toHaveAttribute("tabindex", "-1");
    expect(localStorage.getItem("pelen-theme")).toBe("tokyo-night");

    await user.keyboard("{ArrowRight}");
    expect(rosePine).toHaveFocus();
    expect(rosePine).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("rose-pine");

    await user.keyboard("{End}");
    expect(lastOption).toHaveFocus();
    expect(lastOption).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe(lastTheme.id);

    // Wrap forward from last to first
    await user.keyboard("{ArrowDown}");
    expect(system).toHaveFocus();
    expect(system).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("system");

    // Wrap backward from first to last
    await user.keyboard("{ArrowUp}");
    expect(lastOption).toHaveFocus();
    expect(lastOption).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe(lastTheme.id);

    await user.keyboard("{ArrowLeft}");
    expect(secondLastOption).toHaveFocus();
    expect(secondLastOption).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe(secondLastTheme.id);

    await user.keyboard("{Home}");
    expect(system).toHaveFocus();
    expect(system).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("system");
  });

  it("wraps the desktop popover radio list in a scrollable container", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    await user.click(screen.getByRole("button", { name: "Change theme" }));
    const group = await screen.findByRole("radiogroup", { name: "Theme" });
    const wrapper = findScrollWrapper(group, "max-h-80");
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveClass("max-h-80", "overflow-y-auto");
  });

  it("wraps the mobile sheet radio list in a scrollable container", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    const mobileTrigger = document.querySelector<HTMLButtonElement>("button.md\\:hidden");
    expect(mobileTrigger).not.toBeNull();
    await user.click(mobileTrigger!);
    const group = await screen.findByRole("radiogroup", { name: "Theme" });
    const wrapper = findScrollWrapper(group, "max-h-[60vh]");
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveClass("max-h-[60vh]", "overflow-y-auto");
  });

  it("renders the Sun icon and omits .dark when selecting a light Omarchy theme (Catppuccin Latte)", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    const trigger = screen.getByRole("button", { name: "Change theme" });
    await user.click(trigger);

    await user.click(await screen.findByRole("radio", { name: "Light" }));
    const sunIconMarkup = trigger.querySelector("svg")?.innerHTML;
    expect(sunIconMarkup).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: "Tokyo Night" }));
    const moonIconMarkup = trigger.querySelector("svg")?.innerHTML;
    expect(moonIconMarkup).toBeTruthy();
    expect(moonIconMarkup).not.toBe(sunIconMarkup);

    await user.click(screen.getByRole("radio", { name: "Catppuccin Latte" }));
    expect(document.documentElement.dataset.theme).toBe("catppuccin-latte");
    expect(document.documentElement).not.toHaveClass("dark");
    expect(trigger.querySelector("svg")?.innerHTML).toBe(sunIconMarkup);
    expect(trigger.querySelector("svg")?.innerHTML).not.toBe(moonIconMarkup);
  });

  it("renders the Moon icon and adds .dark when selecting a dark Omarchy theme (Nord)", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    const trigger = screen.getByRole("button", { name: "Change theme" });
    await user.click(trigger);

    await user.click(await screen.findByRole("radio", { name: "Light" }));
    const sunIconMarkup = trigger.querySelector("svg")?.innerHTML;
    expect(sunIconMarkup).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: "Tokyo Night" }));
    const moonIconMarkup = trigger.querySelector("svg")?.innerHTML;
    expect(moonIconMarkup).toBeTruthy();
    expect(moonIconMarkup).not.toBe(sunIconMarkup);

    await user.click(screen.getByRole("radio", { name: "Nord" }));
    expect(document.documentElement.dataset.theme).toBe("nord");
    expect(document.documentElement).toHaveClass("dark");
    expect(trigger.querySelector("svg")?.innerHTML).toBe(moonIconMarkup);
    expect(trigger.querySelector("svg")?.innerHTML).not.toBe(sunIconMarkup);
  });
});
