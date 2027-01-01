import { render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { previews } from "../../site/src/registry/previews/index.js";

function preview(slug: string) {
  const Preview = previews[slug]!;
  return render(() => <Preview />);
}

describe("component page previews", () => {
  it("renders every action button at the same height", () => {
    preview("button");
    for (const name of ["Save changes", "Cancel", "Delete"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("h-9");
    }
  });

  it("keeps the tabs box at a fixed width so it does not move between tabs", () => {
    const { container } = preview("tabs");
    expect(container.firstElementChild).toHaveClass("w-full", "max-w-xs");
  });

  it("pins the collapsible to the top so its trigger does not move on toggle", () => {
    const { container } = preview("collapsible");
    expect(container.firstElementChild).toHaveClass("self-start");
  });

  it("shows filter controls in the sheet", async () => {
    const user = userEvent.setup();
    preview("sheet");
    await user.click(screen.getByRole("button", { name: "Open filters" }));
    await screen.findByRole("dialog", { name: "Filters" });
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("shows only the video player in the video preview", () => {
    const { container } = preview("video-player");
    expect(container.querySelector("video")).not.toBeNull();
    expect(container.querySelector("audio")).toBeNull();
  });
});
