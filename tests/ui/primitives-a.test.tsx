import { createSignal } from "solid-js";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyState,
  Field,
  IconButton,
  Input,
  Kbd,
  Label,
  Separator,
  Skeleton,
  Spinner,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from "../../src/ui/index.js";

describe("Button", () => {
  it("defaults to button type and renders loading state", () => {
    render(() => <Button loading>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("type", "button");
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("applies default, variant, and size classes including buttonVariants", () => {
    render(() => (
      <>
        <Button>Default</Button>
        <Button variant="destructive">Delete</Button>
        <Button variant="outline">Cancel</Button>
        <Button size="sm">Small</Button>
        <Button size="md">Medium</Button>
      </>
    ));

    expect(screen.getByRole("button", { name: "Default" })).toHaveClass(
      "bg-primary",
      "text-primary-foreground",
      "h-9",
      "px-4",
    );
    expect(screen.getByRole("button", { name: "Delete" })).toHaveClass("bg-destructive");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass("border-input");
    expect(screen.getByRole("button", { name: "Small" })).toHaveClass("h-8");
    expect(screen.getByRole("button", { name: "Medium" })).toHaveClass("h-9", "px-4");
    expect(buttonVariants({ variant: "ghost" })).toContain("hover:bg-accent");
  });

  it("fires click handlers when enabled and suppresses clicks when disabled", () => {
    const onEnabledClick = vi.fn();
    const onDisabledClick = vi.fn();

    render(() => (
      <>
        <Button onClick={onEnabledClick}>Enabled</Button>
        <Button disabled onClick={onDisabledClick}>
          Disabled
        </Button>
      </>
    ));

    fireEvent.click(screen.getByRole("button", { name: "Enabled" }));
    fireEvent.click(screen.getByRole("button", { name: "Disabled" }));

    expect(onEnabledClick).toHaveBeenCalledTimes(1);
    expect(onDisabledClick).not.toHaveBeenCalled();
  });

  it("preserves caller-provided aria-busy when idle and overrides when loading", () => {
    render(() => (
      <>
        <Button aria-busy="true">External busy</Button>
        <Button aria-busy="false">Explicit idle</Button>
        <Button loading aria-busy="false">
          Loading wins
        </Button>
      </>
    ));

    expect(screen.getByRole("button", { name: "External busy" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.getByRole("button", { name: "Explicit idle" })).toHaveAttribute(
      "aria-busy",
      "false",
    );
    expect(screen.getByRole("button", { name: "Loading wins" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("updates classes and loading state reactively when props change", () => {
    const [variant, setVariant] = createSignal<"default" | "destructive">("default");
    const [loading, setLoading] = createSignal(false);

    render(() => (
      <Button variant={variant()} loading={loading()}>
        Action
      </Button>
    ));

    const button = screen.getByRole("button", { name: "Action" });
    expect(button).toHaveClass("bg-primary");
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy");

    setVariant("destructive");
    setLoading(true);
    expect(button).toHaveClass("bg-destructive");
    expect(button).not.toHaveClass("bg-primary");
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");

    setLoading(false);
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy");
  });
});

describe("IconButton", () => {
  it("uses its label and always renders icon sizing", () => {
    render(() => (
      <IconButton label="Close">
        <span aria-hidden="true">x</span>
      </IconButton>
    ));
    const button = screen.getByRole("button", { name: "Close" });
    expect(button).toHaveClass("size-9");
    expect(button).toHaveTextContent("x");
  });
});

describe("Badge", () => {
  it("supports the semantic variants", () => {
    render(() => (
      <>
        <Badge variant="success">OK</Badge>
        <Badge variant="warning">Heads up</Badge>
        <Badge variant="destructive">Failed</Badge>
        <Badge variant="info">FYI</Badge>
        <Badge variant="outline">Neutral</Badge>
      </>
    ));

    expect(screen.getByText("OK")).toHaveClass("bg-success");
    expect(screen.getByText("Heads up")).toHaveClass("bg-warning");
    expect(screen.getByText("Failed")).toHaveClass("bg-destructive");
    expect(screen.getByText("FYI")).toHaveClass("bg-info");
    expect(screen.getByText("Neutral")).toHaveClass("border-border");
  });
});

describe("Card parts", () => {
  it("renders the semantic composition and expected part styles", () => {
    render(() => (
      <Card>
        <CardHeader>
          <CardTitle>Title</CardTitle>
          <CardDescription>Description</CardDescription>
        </CardHeader>
        <CardContent>Body</CardContent>
        <CardFooter>Actions</CardFooter>
      </Card>
    ));
    expect(screen.getByRole("heading", { level: 3, name: "Title" })).toHaveClass("font-semibold");
    expect(screen.getByText("Description")).toBeInTheDocument();
    expect(screen.getByText("Body")).toBeInTheDocument();
    expect(screen.getByText("Actions")).toHaveClass("flex");
  });
});

describe("Input and Textarea", () => {
  it("marks invalid controls and forwards textarea attributes", () => {
    render(() => (
      <>
        <Input aria-label="Email" invalid />
        <Textarea aria-label="Message" rows={4} value="Hello" invalid />
      </>
    ));
    expect(screen.getByRole("textbox", { name: "Email" })).toHaveAttribute("aria-invalid", "true");
    const textarea = screen.getByRole("textbox", { name: "Message" });
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(textarea).toHaveAttribute("rows", "4");
    expect(textarea).toHaveValue("Hello");
    expect(textarea).toHaveClass("min-h-[80px]");
  });
});

describe("Label", () => {
  it("renders a label and forwards for", () => {
    render(() => <Label for="email">Email</Label>);
    expect(screen.getByText("Email").tagName).toBe("LABEL");
    expect(screen.getByText("Email")).toHaveAttribute("for", "email");
  });
});

describe("Field", () => {
  it("provides ids, description/error references, and invalid state", () => {
    render(() => (
      <Field label="Email" id="email" description="Work address" error="Required">
        {(field) => (
          <Input
            id={field.id}
            aria-describedby={field.describedBy}
            aria-invalid={field.invalid ? "true" : undefined}
          />
        )}
      </Field>
    ));
    const input = screen.getByRole("textbox", { name: "Email" });
    expect(input).toHaveAttribute("id", "email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    const describedIds = input.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(describedIds).toHaveLength(2);
    expect(describedIds.every((id) => document.getElementById(id) !== null)).toBe(true);
    expect(screen.getByRole("alert")).toHaveTextContent("Required");
    expect(screen.getByRole("alert")).toHaveClass("text-destructive");
  });
});

describe("Alert", () => {
  it("uses alert role for destructive and status role otherwise", () => {
    const { unmount } = render(() => (
      <Alert variant="destructive">
        <AlertTitle>Problem</AlertTitle>
        <AlertDescription>Try again</AlertDescription>
      </Alert>
    ));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Problem")).toBeInTheDocument();
    expect(screen.getByText("Try again")).toBeInTheDocument();
    unmount();
    render(() => <Alert variant="success">Saved</Alert>);
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });
});

describe("EmptyState", () => {
  it("renders title, description, and action", () => {
    render(() => (
      <EmptyState title="No results" description="Try another search" action={<Button>Search</Button>} />
    ));
    expect(screen.getByText("No results")).toBeInTheDocument();
    expect(screen.getByText("Try another search")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  });
});

describe("Skeleton and Spinner", () => {
  it("hides skeletons and exposes a labeled status spinner", () => {
    const { container } = render(() => (
      <>
        <Skeleton />
        <Spinner label="Sending" />
      </>
    ));
    expect(container.querySelector('[aria-hidden="true"]')).toHaveClass("animate-pulse");
    expect(screen.getByRole("status")).toHaveTextContent("Sending");
    expect(screen.getByText("Sending")).toHaveClass("sr-only");
  });
});

describe("Separator", () => {
  it("supports decorative and semantic orientations", () => {
    const { unmount } = render(() => <Separator orientation="vertical" />);
    expect(screen.getByRole("separator")).toHaveAttribute("aria-orientation", "vertical");
    unmount();
    render(() => <Separator decorative />);
    expect(screen.getByRole("none")).toBeInTheDocument();
  });
});

describe("Table parts", () => {
  it("wraps the table and renders table semantics", () => {
    const { container } = render(() => (
      <Table>
        <TableCaption>Recent messages</TableCaption>
        <TableHeader>
          <TableRow><TableHead>Message</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          <TableRow><TableCell>Hello</TableCell></TableRow>
        </TableBody>
      </Table>
    ));
    expect(container.querySelector("div.overflow-auto table")).not.toBeNull();
    expect(screen.getByRole("columnheader", { name: "Message" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Hello" })).toBeInTheDocument();
    expect(screen.getByText("Recent messages")).toBeInTheDocument();
  });
});

describe("Kbd", () => {
  it("renders keyboard text in a kbd element", () => {
    render(() => <Kbd>⌘K</Kbd>);
    expect(screen.getByText("⌘K").tagName).toBe("KBD");
  });
});

describe("composed UI accessibility", () => {
  it("has no axe violations", async () => {
    const { container } = render(() => (
      <Card>
        <CardHeader>
          <CardTitle>Settings</CardTitle>
          <CardDescription>Update your profile</CardDescription>
        </CardHeader>
        <CardContent>
          <Field label="Name" description="Your display name">
            {(field) => <Input id={field.id} aria-describedby={field.describedBy} />}
          </Field>
          <Field label="About">
            {(field) => <Textarea id={field.id} aria-describedby={field.describedBy} />}
          </Field>
          <Badge>Active</Badge>
          <Alert><AlertTitle>Saved</AlertTitle><AlertDescription>Changes are saved.</AlertDescription></Alert>
          <Table>
            <TableCaption>Profile history</TableCaption>
            <TableHeader><TableRow><TableHead>Name</TableHead></TableRow></TableHeader>
            <TableBody><TableRow><TableCell>Alex</TableCell></TableRow></TableBody>
          </Table>
        </CardContent>
        <CardFooter><Button>Save</Button></CardFooter>
      </Card>
    ));
    expect(await axe(container)).toHaveNoViolations();
  });
});
