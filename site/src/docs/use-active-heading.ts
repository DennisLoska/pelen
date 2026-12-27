import { useLocation } from "@solidjs/router";
import { createEffect, createSignal, on, onCleanup, type Accessor } from "solid-js";
import type { DocHeading } from "./doc-prose.js";
import {
  observeActiveHeading,
  parseHashHeadingId,
  type ActiveHeadingObserver,
} from "./toc-scrollspy.js";

export interface UseActiveHeadingOptions {
  /** Extracted `h2`/`h3` headings for the current document. */
  headings: Accessor<readonly DocHeading[]>;
  /** Whether tracking is enabled (for example when the TOC is rendered). @default true */
  enabled?: Accessor<boolean>;
  /** Optional TOC scroll container kept scrolled so the active item stays in view. */
  tocRef?: () => HTMLElement | undefined;
}

export interface ActiveHeadingHandle {
  /** Currently active heading ID, or `undefined` when inactive. */
  activeId: Accessor<string | undefined>;
  /** Immediately marks a heading active (e.g. on TOC link click). */
  selectHeading: (id: string) => void;
}

function keepActiveLinkInView(toc: HTMLElement | undefined, activeId: string | undefined): void {
  if (!toc || !toc.isConnected || !activeId) return;
  if (toc.scrollHeight <= toc.clientHeight) return;
  const activeLink = toc.querySelector<HTMLElement>('[aria-current="location"]');
  if (!activeLink) return;
  const tocRect = toc.getBoundingClientRect();
  const linkRect = activeLink.getBoundingClientRect();
  const padding = 24;
  if (linkRect.top < tocRect.top + padding) {
    toc.scrollTop -= tocRect.top + padding - linkRect.top;
  } else if (linkRect.bottom > tocRect.bottom - padding) {
    toc.scrollTop += linkRect.bottom - (tocRect.bottom - padding);
  }
}

/** Tracks the currently active heading in a docs page TOC across scroll, hash changes, and route navigation. */
export function useActiveHeading(options: UseActiveHeadingOptions): ActiveHeadingHandle {
  let location: ReturnType<typeof useLocation> | undefined;
  try {
    location = useLocation();
  } catch {
    location = undefined;
  }

  const enabled = () => (options.enabled ? options.enabled() : true);
  const initialHeadingIds = options.headings().map((heading) => heading.id);
  const initialHash = location?.hash ?? (typeof window !== "undefined" ? window.location.hash : undefined);
  const initialActive = enabled()
    ? (parseHashHeadingId(initialHash, initialHeadingIds) ?? initialHeadingIds[0])
    : undefined;

  const [activeId, setActiveId] = createSignal<string | undefined>(initialActive);
  let controller: ActiveHeadingObserver | undefined;

  createEffect(
    on([options.headings, enabled], ([headings, isEnabled]) => {
      if (!isEnabled || headings.length === 0) {
        controller = undefined;
        setActiveId(undefined);
        return;
      }

      const headingIds = headings.map((heading) => heading.id);
      const currentHash = location?.hash ?? (typeof window !== "undefined" ? window.location.hash : undefined);
      const observer = observeActiveHeading({
        headingIds,
        initialHash: currentHash,
        onActiveChange: setActiveId,
      });
      controller = observer;

      onCleanup(() => {
        observer.dispose();
        if (controller === observer) {
          controller = undefined;
        }
      });
    }),
  );

  if (location) {
    const routerLocation = location;
    createEffect(
      on(
        () => routerLocation.hash,
        (hash) => {
          controller?.syncHash(hash);
        },
        { defer: true },
      ),
    );
  }

  createEffect(() => {
    keepActiveLinkInView(options.tocRef?.(), activeId());
  });

  return {
    activeId,
    selectHeading: (id: string) => {
      if (controller) {
        controller.selectHeading(id);
      } else if (options.headings().some((heading) => heading.id === id)) {
        setActiveId(id);
      }
    },
  };
}
