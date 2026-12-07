import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { THEMES } from "../../src/themes/palettes.js";
import { ThemeSwitcher } from "../../src/ui/index.js";
import { describe, expect, it } from "vitest";

const normalizedColor = (color: string): string => {
  const hex = color.slice(1);
  const values = hex.match(/.{2}/g)?.map((part) => Number.parseInt(part, 16)) ?? [];
  return `rgb(${values.join(", ")})`;
};

describe("ThemeSwitcher", () => {
  it("renders desktop and mobile triggers", () => {
    render(() => <ThemeSwitcher />);
    expect(screen.getByRole("button", { name: "Change theme" })).toHaveClass(
      "hidden",
      "md:inline-flex",
    );
    expect(document.querySelector("button.md\\:hidden")).toBeInTheDocument();
  });

  it("opens the theme radiogroup with four choices and matching swatches", async () => {
    const user = userEvent.setup();
    render(() => <ThemeSwitcher />);
    await user.click(screen.getByRole("button", { name: "Change theme" }));
    const group = await screen.findByRole("radiogroup", { name: "Theme" });
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(4);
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

    const system = await screen.findByRole("radio", { name: "System" });
    const tokyoNight = screen.getByRole("radio", { name: "Tokyo Night" });
    const rosePine = screen.getByRole("radio", { name: "Rosé Pine" });
    const light = screen.getByRole("radio", { name: "Light" });

    expect(system).toHaveAttribute("tabindex", "0");
    expect(tokyoNight).toHaveAttribute("tabindex", "-1");
    expect(rosePine).toHaveAttribute("tabindex", "-1");
    expect(light).toHaveAttribute("tabindex", "-1");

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
    expect(light).toHaveFocus();
    expect(light).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("light");

    // Wrap forward from last to first
    await user.keyboard("{ArrowDown}");
    expect(system).toHaveFocus();
    expect(system).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("system");

    // Wrap backward from first to last
    await user.keyboard("{ArrowUp}");
    expect(light).toHaveFocus();
    expect(light).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("light");

    await user.keyboard("{ArrowLeft}");
    expect(rosePine).toHaveFocus();
    expect(rosePine).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("rose-pine");

    await user.keyboard("{Home}");
    expect(system).toHaveFocus();
    expect(system).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("pelen-theme")).toBe("system");
  });
});
