import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { ProviderModelTabs } from "../../src/ui/ai/provider-model-tabs.js";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../src/ui/primitives/collapsible.js";

describe("ProviderModelTabs", () => {
  it("clears stale tabindex='0' on nested tabpanels mutated while collapsed, and preserves tabindex='0' on non-focusable panels", async () => {
    const user = userEvent.setup();
    const [extraItems, setExtraItems] = createSignal(false);
    const [provider, setProvider] = createSignal("openai");

    render(() => (
      <main>
        <Collapsible forceMount defaultOpen={false}>
          <CollapsibleTrigger>Toggle provider tabs</CollapsibleTrigger>
          <CollapsibleContent>
            <ProviderModelTabs
              tabs={[
                { id: "openai", label: "OpenAI", countText: "1/1", matchedCount: 1 },
                { id: "empty", label: "Empty", countText: "0/0", matchedCount: 0 },
              ]}
              query=""
              onQueryChange={() => {}}
              activeProvider={provider()}
              onActiveProviderChange={setProvider}
              searchable
              searchLabel="Search providers"
              searchPlaceholder="Filter"
              tabsLabel="Capability providers"
              renderPanel={(providerId) =>
                providerId === "openai" ? (
                  <div>
                    <button type="button">Select gpt-6.2-sol</button>
                    {extraItems() ? <button type="button">Select gpt-6-luna</button> : null}
                  </div>
                ) : (
                  <p>No interactive controls here</p>
                )
              }
            />
          </CollapsibleContent>
        </Collapsible>
      </main>
    ));

    // Expanding a forceMount collapsible with nested ProviderModelTabs must clear stale tabindex="0"
    const toggle = screen.getByRole("button", { name: "Toggle provider tabs" });
    await user.click(toggle);
    await waitFor(() => {
      const panel = screen.getByRole("tabpanel");
      expect(panel).not.toHaveAttribute("tabindex");
    });

    // Collapse, mutate panel DOM while hidden (triggers Kobalte MutationObserver to set tabindex="0"), then re-expand
    await user.click(toggle);
    setExtraItems(true);
    await waitFor(() => {
      const hiddenPanel = document.querySelector('[role="tabpanel"]');
      expect(hiddenPanel).toHaveAttribute("tabindex", "0");
    });

    await user.click(toggle);
    await waitFor(() => {
      const panel = screen.getByRole("tabpanel");
      expect(panel).not.toHaveAttribute("tabindex");
    });

    // Switching to a tabpanel with zero tabbable descendants keeps tabindex="0" for keyboard accessibility
    await user.click(screen.getByRole("tab", { name: /Empty/ }));
    await waitFor(() => {
      const emptyPanel = screen.getByRole("tabpanel");
      expect(emptyPanel).toHaveAttribute("tabindex", "0");
    });
  });
});
