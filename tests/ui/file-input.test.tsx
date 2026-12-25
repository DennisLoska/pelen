import { fireEvent, render, screen } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import { FileDropzone, FileInput } from "../../src/ui/primitives/file-input.js";

function makeFile(name: string, content = "hello", type = "text/plain"): File {
  return new File([content], name, { type });
}

function setInputFiles(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, "files", {
    value: files,
    configurable: true,
  });
}

describe("FileInput", () => {
  it("renders accessible trigger button with default single/multiple labels and custom children", () => {
    const onFiles = vi.fn();

    const single = render(() => <FileInput onFiles={onFiles} />);
    expect(screen.getByRole("button", { name: "Choose file" })).toBeInTheDocument();
    single.unmount();

    const multi = render(() => <FileInput multiple onFiles={onFiles} />);
    expect(screen.getByRole("button", { name: "Choose files" })).toBeInTheDocument();
    multi.unmount();

    const custom = render(() => (
      <FileInput onFiles={onFiles}>
        <span>Upload avatar</span>
      </FileInput>
    ));
    expect(screen.getByRole("button", { name: "Upload avatar" })).toBeInTheDocument();
    custom.unmount();
  });

  it("clicks the hidden file input when the trigger button is clicked", () => {
    const onFiles = vi.fn();
    const { container, unmount } = render(() => <FileInput onFiles={onFiles} />);

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    const clickSpy = vi.spyOn(input, "click");

    fireEvent.click(screen.getByRole("button", { name: "Choose file" }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("invokes onFiles with a File[] array and resets input.value to '' so re-selecting the same file fires again", () => {
    const onFiles = vi.fn();
    const { container, unmount } = render(() => (
      <FileInput multiple onFiles={onFiles} />
    ));

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const valueSetterSpy = vi.spyOn(input, "value", "set");
    const fileA = makeFile("notes.txt", "abc");
    const fileB = makeFile("report.csv", "1,2,3", "text/csv");

    setInputFiles(input, [fileA, fileB]);
    fireEvent.change(input);

    expect(onFiles).toHaveBeenCalledTimes(1);
    const firstCallFiles = onFiles.mock.calls[0]?.[0];
    expect(Array.isArray(firstCallFiles)).toBe(true);
    expect(firstCallFiles).toEqual([fileA, fileB]);
    expect(valueSetterSpy).toHaveBeenCalledWith("");
    expect(input.value).toBe("");

    // Re-selecting the exact same file fires onFiles a second time.
    setInputFiles(input, [fileA]);
    fireEvent.change(input);

    expect(onFiles).toHaveBeenCalledTimes(2);
    expect(onFiles.mock.calls[1]?.[0]).toEqual([fileA]);
    expect(input.value).toBe("");
    unmount();
  });

  it("does not invoke onFiles when the selection is empty", () => {
    const onFiles = vi.fn();
    const { container, unmount } = render(() => <FileInput onFiles={onFiles} />);

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    setInputFiles(input, []);
    fireEvent.change(input);

    expect(onFiles).not.toHaveBeenCalled();
    unmount();
  });

  it("forwards accept, multiple, disabled, id, name, data-testid, and aria-label", () => {
    const onFiles = vi.fn();
    const { container, unmount } = render(() => (
      <FileInput
        id="avatar-input"
        name="avatar"
        data-testid="avatar-trigger"
        aria-label="Upload profile image"
        accept="image/png,image/jpeg"
        multiple
        disabled
        class="custom-file-input"
        onFiles={onFiles}
      />
    ));

    const trigger = screen.getByTestId("avatar-trigger");
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute("aria-label", "Upload profile image");
    expect(trigger).toHaveClass("custom-file-input");

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toHaveAttribute("id", "avatar-input");
    expect(input).toHaveAttribute("name", "avatar");
    expect(input).toHaveAttribute("accept", "image/png,image/jpeg");
    expect(input).toHaveAttribute("multiple");
    expect(input).toBeDisabled();

    const clickSpy = vi.spyOn(input, "click");
    fireEvent.click(trigger);
    expect(clickSpy).not.toHaveBeenCalled();

    setInputFiles(input, [makeFile("avatar.png", "png", "image/png")]);
    fireEvent.change(input);
    expect(onFiles).not.toHaveBeenCalled();
    unmount();
  });

  it("passes axe accessibility checks", async () => {
    const { container, unmount } = render(() => (
      <div>
        <FileInput onFiles={() => {}} />
        <FileInput multiple aria-label="Attach documents" onFiles={() => {}} />
        <FileInput disabled onFiles={() => {}} />
      </div>
    ));

    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });
});

describe("FileDropzone", () => {
  it("renders accessible button dropzone with default/custom title, description, and accept hint", () => {
    const onFiles = vi.fn();

    const defaults = render(() => (
      <FileDropzone
        accept=".pdf,.txt"
        onFiles={onFiles}
      />
    ));
    const defaultButton = screen.getByRole("button");
    expect(defaultButton).toBeInTheDocument();
    expect(defaultButton.textContent).toContain(".pdf,.txt");
    defaults.unmount();

    const custom = render(() => (
      <FileDropzone
        id="doc-dropzone"
        name="docs"
        data-testid="doc-zone"
        aria-label="Document upload zone"
        title="Drop your documents"
        description="PDF or plain text up to 10 MB"
        accept=".pdf,.txt"
        class="custom-dropzone"
        onFiles={onFiles}
      />
    ));
    const zone = screen.getByTestId("doc-zone");
    expect(zone.tagName).toBe("BUTTON");
    expect(zone).toHaveAttribute("type", "button");
    expect(zone).toHaveAttribute("aria-label", "Document upload zone");
    expect(zone).toHaveClass("custom-dropzone");
    expect(screen.getByText("Drop your documents")).toBeInTheDocument();
    expect(screen.getByText("PDF or plain text up to 10 MB")).toBeInTheDocument();

    const input = custom.container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toHaveAttribute("id", "doc-dropzone");
    expect(input).toHaveAttribute("name", "docs");
    expect(input).toHaveAttribute("accept", ".pdf,.txt");
    custom.unmount();
  });

  it("opens the hidden file input on click and resets input.value to '' after pick", () => {
    const onFiles = vi.fn();
    const { container, unmount } = render(() => (
      <FileDropzone data-testid="dropzone" onFiles={onFiles} />
    ));

    const zone = screen.getByTestId("dropzone");
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, "click");
    const valueSetterSpy = vi.spyOn(input, "value", "set");

    fireEvent.click(zone);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const file = makeFile("draft.md", "# Draft", "text/markdown");
    setInputFiles(input, [file]);
    fireEvent.change(input);

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(valueSetterSpy).toHaveBeenCalledWith("");
    expect(input.value).toBe("");
    unmount();
  });

  it("tracks drag-over state across nested children and clears it on dragleave and drop", () => {
    const onFiles = vi.fn();
    const { unmount } = render(() => (
      <FileDropzone data-testid="dropzone" onFiles={onFiles}>
        <span data-testid="inner-child">Drop here</span>
      </FileDropzone>
    ));

    const zone = screen.getByTestId("dropzone");
    const inner = screen.getByTestId("inner-child");

    expect(zone.getAttribute("data-dragging")).not.toBe("true");

    fireEvent.dragEnter(zone);
    expect(zone).toHaveAttribute("data-dragging", "true");

    // Entering a nested child and leaving it should not prematurely clear dragging state.
    fireEvent.dragEnter(inner);
    fireEvent.dragLeave(inner);
    expect(zone).toHaveAttribute("data-dragging", "true");

    // Leaving the outer zone clears dragging state.
    fireEvent.dragLeave(zone);
    expect(zone.getAttribute("data-dragging")).not.toBe("true");

    // dragOver also activates dragging state.
    fireEvent.dragOver(zone);
    expect(zone).toHaveAttribute("data-dragging", "true");

    const file1 = makeFile("first.txt");
    const file2 = makeFile("second.txt");
    fireEvent.drop(zone, {
      dataTransfer: { files: [file1, file2] },
    });

    expect(zone.getAttribute("data-dragging")).not.toBe("true");
    // Single-file mode (default) slices to 1 file.
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([file1]);
    unmount();
  });

  it("passes all dropped files when multiple is true", () => {
    const onFiles = vi.fn();
    const { unmount } = render(() => (
      <FileDropzone data-testid="dropzone" multiple onFiles={onFiles} />
    ));

    const zone = screen.getByTestId("dropzone");
    const file1 = makeFile("one.txt");
    const file2 = makeFile("two.txt");

    fireEvent.dragEnter(zone);
    expect(zone).toHaveAttribute("data-dragging", "true");

    fireEvent.drop(zone, {
      dataTransfer: { files: [file1, file2] },
    });

    expect(zone.getAttribute("data-dragging")).not.toBe("true");
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles).toHaveBeenCalledWith([file1, file2]);
    unmount();
  });

  it("ignores drag-over highlight and drop events when disabled", () => {
    const onFiles = vi.fn();
    const { unmount } = render(() => (
      <FileDropzone data-testid="dropzone" disabled onFiles={onFiles} />
    ));

    const zone = screen.getByTestId("dropzone");
    expect(zone).toBeDisabled();

    fireEvent.dragEnter(zone);
    fireEvent.dragOver(zone);
    expect(zone.getAttribute("data-dragging")).not.toBe("true");

    fireEvent.drop(zone, {
      dataTransfer: { files: [makeFile("blocked.txt")] },
    });
    expect(onFiles).not.toHaveBeenCalled();
    unmount();
  });

  it("passes axe accessibility checks", async () => {
    const { container, unmount } = render(() => (
      <div>
        <FileDropzone onFiles={() => {}} />
        <FileDropzone
          title="Upload spreadsheets"
          description="CSV or XLSX"
          accept=".csv,.xlsx"
          multiple
          onFiles={() => {}}
        />
        <FileDropzone disabled aria-label="Disabled upload zone" onFiles={() => {}} />
      </div>
    ));

    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });
});
