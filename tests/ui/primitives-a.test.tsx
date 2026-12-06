import { render, screen } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { describe, expect, it } from "vitest";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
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
  });
});

describe("IconButton", () => {
  it("uses its label and defaults to icon sizing", () => {
    render(() => <IconButton label="Close">x</IconButton>);
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("size-9");
  });
});

describe("Badge", () => {
  it("supports the semantic variants", () => {
    render(() => <Badge variant="warning">Heads up</Badge>);
    expect(screen.getByText("Heads up")).toBeInTheDocument();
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
