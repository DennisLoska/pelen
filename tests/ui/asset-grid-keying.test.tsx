import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createComputed, createRoot, createSignal, onMount } from "solid-js";
import { createStore } from "solid-js/store";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { AssetGrid } from "../../src/ui/media/asset-grid.js";
import { createLiveItem } from "../../src/ui/media/keyed-rows.js";
import { MediaCard, type MediaCardItem } from "../../src/ui/media/media-card.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../src/ui/primitives/dropdown-menu.js";

const make = (id: string, extra: Partial<MediaCardItem> = {}): MediaCardItem => ({
  id,
  kind: "image",
  url: `/${id}.png`,
  title: `Asset ${id}`,
  meta: ["PNG"],
  ...extra,
});
const clone = (items: readonly MediaCardItem[]): MediaCardItem[] =>
  items.map((item) => ({ ...item, meta: Array.isArray(item.meta) ? [...item.meta] : item.meta }));

function createProbe() {
  const mounts: string[] = [];
  function Probe(props: { name: string }) {
    const [count, setCount] = createSignal(0);
    onMount(() => mounts.push(props.name));
    return (
      <button type="button" data-testid={props.name} onClick={() => setCount((n) => n + 1)}>
        {`${props.name}:${count()}`}
      </button>
    );
  }
  return { mounts, Probe };
}

describe("AssetGrid keyed stability", () => {
  it("keeps stateful slot children when items are replaced by clones", async () => {
    const { mounts, Probe } = createProbe();
    const [items, setItems] = createSignal([make("a")]);
    render(() => (
      <AssetGrid
        items={items()}
        renderActions={(item) => <Probe name={`actions-${item.id}`} />}
        renderBody={(item) => <Probe name={`body-${item.id}`} />}
        renderFooter={(item) => <Probe name={`footer-${item.id}`} />}
        renderSections={(item) => [{ title: "Details", content: <Probe name={`section-${item.id}`} /> }]}
      />
    ));
    const names = ["actions-a", "body-a", "footer-a", "section-a"];
    const card = screen.getByRole("article");
    const nodes = names.map((name) => screen.getByTestId(name));
    for (const node of nodes) await fireEvent.click(node);

    setItems(clone(items()));
    setItems(clone(items()));

    expect(screen.getByRole("article")).toBe(card);
    names.forEach((name, i) => {
      expect(screen.getByTestId(name)).toBe(nodes[i]);
      expect(nodes[i]).toHaveTextContent(`${name}:1`);
    });
    expect([...mounts].sort()).toEqual([...names].sort());
  });

  it("keeps an open dropdown mounted and updates its label in place", async () => {
    const [items, setItems] = createSignal([make("a")]);
    render(() => (
      <AssetGrid
        items={items()}
        renderActions={(item) => (
          <DropdownMenu defaultOpen>
            <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>{`Rename ${item.title}`}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />
    ));
    const menu = await screen.findByRole("menu");
    setItems([make("a", { title: "Renamed" })]);
    expect(screen.getByRole("menu")).toBe(menu);
    expect(screen.getByRole("menuitem")).toHaveTextContent("Rename Renamed");
  });

  it("re-runs a renderer body only when a field it read changes", () => {
    let runs = 0;
    const [items, setItems] = createSignal([make("a", { subtitle: "Draft" })]);
    render(() => (
      <AssetGrid
        items={items()}
        renderBody={(item) => {
          runs += 1;
          const title = item.title;
          const pills = item.meta;
          return <p>{`${title} ${String(pills)}`}</p>;
        }}
      />
    ));
    expect(runs).toBe(1);
    setItems([make("a", { subtitle: "Final" })]);
    expect(screen.getByText("Final")).toBeInTheDocument();
    expect(runs).toBe(1);
    setItems([make("a", { subtitle: "Final", title: "Renamed" })]);
    expect(runs).toBe(2);
    expect(screen.getByText("Renamed PNG")).toBeInTheDocument();
  });

  it("keeps outer signals reactive in renderer bodies", () => {
    const [flagged, setFlagged] = createSignal<ReadonlySet<string>>(new Set());
    render(() => (
      <AssetGrid
        items={[make("a")]}
        renderFooter={(item) => (flagged().has(item.id) ? <b>Flagged</b> : <i>Approved</i>)}
      />
    ));
    expect(screen.getByText("Approved")).toBeInTheDocument();
    setFlagged(new Set(["a"]));
    expect(screen.getByText("Flagged")).toBeInTheDocument();
  });

  it("moves, filters, inserts and removes rows without remounting survivors", () => {
    const { mounts, Probe } = createProbe();
    const [items, setItems] = createSignal([make("a"), make("b"), make("c")]);
    render(() => <AssetGrid items={items()} renderBody={(item) => <Probe name={item.id} />} />);
    const [a, , c] = screen.getAllByRole("article");
    setItems([make("c"), make("a"), make("d")]);
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(3);
    expect(cards[0]).toBe(c);
    expect(cards[1]).toBe(a);
    expect(mounts).toEqual(["a", "b", "c", "d"]);
    setItems([]);
    expect(screen.queryAllByRole("article")).toHaveLength(0);
  });

  it("renders duplicate ids by occurrence", () => {
    const pair = () => [make("dup", { title: "First" }), make("dup", { title: "Second" })];
    const [items, setItems] = createSignal(pair());
    render(() => <AssetGrid items={items()} />);
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(2);
    setItems(pair());
    expect(screen.getAllByRole("article")).toEqual(cards);
    setItems([make("dup", { title: "Only" })]);
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Only")).toBeInTheDocument();
  });

  it("passes the raw current item to onItemOpen and onImageError", async () => {
    const onItemOpen = vi.fn<(item: MediaCardItem, index: number) => void>();
    const onImageError = vi.fn<(item: MediaCardItem, event: Event) => void>();
    const [items, setItems] = createSignal([make("a"), make("b")]);
    render(() => (
      <AssetGrid items={items()} lightbox={false} onItemOpen={onItemOpen} onImageError={onImageError} />
    ));
    const next = [make("b"), make("a")];
    setItems(next);
    await fireEvent.click(screen.getByRole("button", { name: "Open Asset a" }));
    await fireEvent.error(screen.getByRole("img", { name: "Asset b" }));
    expect(onItemOpen.mock.calls[0]![0]).toBe(next[1]);
    expect(onItemOpen.mock.calls[0]![1]).toBe(1);
    expect(onImageError.mock.calls[0]![0]).toBe(next[0]);
    expect(onImageError.mock.calls[0]![1]).toBeInstanceOf(Event);
  });

  it("tracks fine-grained createStore record meta updates after replacing items with clones", async () => {
    type RecordMetaItem = Omit<MediaCardItem, "meta"> & { meta: Record<string, string> };
    const makeRecord = (status: string): RecordMetaItem => ({
      ...make("a"),
      meta: { status },
    });
    const { mounts, Probe } = createProbe();
    const [state, setState] = createStore<{ items: RecordMetaItem[] }>({
      items: [makeRecord("draft")],
    });
    render(() => (
      <AssetGrid
        items={state.items}
        renderBody={(item) => (
          <>
            <Probe name={`body-${item.id}`} />
            <span data-testid="slot-status">
              {(item.meta as Record<string, string>).status}
            </span>
          </>
        )}
      />
    ));

    const card = screen.getByRole("article");
    const probe = screen.getByTestId("body-a");
    await fireEvent.click(probe);
    expect(screen.getByText("status: draft")).toBeInTheDocument();
    expect(screen.getByTestId("slot-status")).toHaveTextContent("draft");

    setState("items", [makeRecord("draft")]);
    expect(screen.getByRole("article")).toBe(card);
    expect(screen.getByTestId("body-a")).toBe(probe);
    expect(probe).toHaveTextContent("body-a:1");

    setState("items", 0, "meta", "status", "approved");
    expect(screen.getByText("status: approved")).toBeInTheDocument();
    expect(screen.getByTestId("slot-status")).toHaveTextContent("approved");
    expect(screen.getByRole("article")).toBe(card);
    expect(screen.getByTestId("body-a")).toBe(probe);
    expect(probe).toHaveTextContent("body-a:1");
    expect(mounts).toEqual(["body-a"]);
  });

  it("tracks fine-grained createStore array meta updates after replacing items with clones", async () => {
    type ArrayMetaItem = Omit<MediaCardItem, "meta"> & { meta: string[] };
    const makeArray = (format: string): ArrayMetaItem => ({
      ...make("a"),
      meta: [format],
    });
    const { mounts, Probe } = createProbe();
    const [state, setState] = createStore<{ items: ArrayMetaItem[] }>({
      items: [makeArray("PNG")],
    });
    render(() => (
      <AssetGrid
        items={state.items}
        renderBody={(item) => (
          <>
            <Probe name={`body-${item.id}`} />
            <span data-testid="slot-format">{`slot:${(item.meta as readonly string[])[0]}`}</span>
          </>
        )}
      />
    ));

    const card = screen.getByRole("article");
    const probe = screen.getByTestId("body-a");
    await fireEvent.click(probe);
    expect(screen.getByText("PNG")).toBeInTheDocument();
    expect(screen.getByTestId("slot-format")).toHaveTextContent("slot:PNG");

    setState("items", [makeArray("PNG")]);
    expect(screen.getByRole("article")).toBe(card);
    expect(screen.getByTestId("body-a")).toBe(probe);
    expect(probe).toHaveTextContent("body-a:1");

    setState("items", 0, "meta", 0, "WEBP");
    expect(screen.getByText("WEBP")).toBeInTheDocument();
    expect(screen.getByTestId("slot-format")).toHaveTextContent("slot:WEBP");
    expect(screen.getByRole("article")).toBe(card);
    expect(screen.getByTestId("body-a")).toBe(probe);
    expect(probe).toHaveTextContent("body-a:1");
    expect(mounts).toEqual(["body-a"]);
  });

  it("has no axe violations with every slot filled", async () => {
    const { container } = render(() => (
      <main>
        <AssetGrid
          items={[make("a")]}
          onToggleSelect={() => {}}
          renderActions={() => <button type="button">Inspect</button>}
          renderSections={() => [{ title: "Details", collapsible: true, entries: { Format: "PNG" } }]}
          renderFooter={() => <span>Approved</span>}
        />
      </main>
    ));
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("MediaCard", () => {
  it("reports image load errors, but not rejected URLs", async () => {
    const onImageError = vi.fn();
    const item = make("a");
    const { container } = render(() => (
      <>
        <MediaCard item={item} onImageError={onImageError} />
        <MediaCard item={make("bad", { url: "javascript:alert(1)" })} onImageError={onImageError} />
      </>
    ));
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(onImageError).not.toHaveBeenCalled();
    await fireEvent.error(screen.getByRole("img", { name: "Asset a" }));
    expect(onImageError).toHaveBeenCalledTimes(1);
    expect(onImageError.mock.calls[0]![0]).toBe(item);
  });

  it("keeps a section collapsed when its object is rebuilt", async () => {
    const withSection = (value: number) =>
      make("a", { sections: [{ title: "Details", collapsible: true, entries: { Seed: value } }] });
    const [item, setItem] = createSignal(withSection(1));
    render(() => <MediaCard item={item()} />);
    const toggle = screen.getByRole("button", { name: "Details" });
    await fireEvent.click(toggle);
    setItem(withSection(2));
    expect(screen.getByRole("button", { name: "Details" })).toBe(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await fireEvent.click(toggle);
    expect(screen.getByText("2")).toBeInTheDocument();
  });
});

describe("createLiveItem", () => {
  it("supports spread and in, and rejects writes", () => {
    createRoot((dispose) => {
      const [current] = createSignal(make("a"));
      const live = createLiveItem(current);
      expect({ ...live }).toEqual(current());
      expect("title" in live).toBe(true);
      expect("subtitle" in live).toBe(false);
      expect(() => { live.title = "changed"; }).toThrow(TypeError);
      expect(Reflect.defineProperty(live, "title", { value: "changed" })).toBe(false);
      expect(Reflect.deleteProperty(live, "title")).toBe(false);
      expect(current().title).toBe("Asset a");
      dispose();
    });
  });

  it("gates tracked reads by value, and stays readable after disposal", () => {
    let metaRuns = 0;
    const { live, setCurrent, dispose } = createRoot((disposeRoot) => {
      const [current, set] = createSignal(make("a", { meta: { fps: 24, codec: "H.264" } }));
      const item = createLiveItem(current);
      createComputed(() => {
        metaRuns += 1;
        void item.meta;
      });
      return { live: item, setCurrent: set, dispose: disposeRoot };
    });
    setCurrent(make("a", { title: "Renamed", meta: { fps: 24, codec: "H.264" } }));
    expect(metaRuns).toBe(1);
    expect(live.title).toBe("Renamed");
    setCurrent(make("a", { meta: { codec: "H.264", fps: 24 } }));
    expect(metaRuns).toBe(2);
    dispose();
    createRoot((disposeReader) => {
      createComputed(() => expect(live.id).toBe("a"));
      disposeReader();
    });
  });
});
