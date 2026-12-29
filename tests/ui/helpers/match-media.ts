export const DESKTOP_MEDIA_QUERY = "(min-width: 48rem)";
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
export const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

export interface MatchMediaMock {
  queries: string[];
  setMatches(next: boolean): void;
  listenerCount(): number;
  restore(): void;
}

/** Fakes `window.matchMedia`: only `targetQuery` can match, and only its listeners are tracked. */
export function mockMatchMedia(targetQuery: string, initialMatches: boolean): MatchMediaMock {
  const original = window.matchMedia;
  let matches = initialMatches;
  const queries: string[] = [];
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  window.matchMedia = ((query: string) => {
    queries.push(query);
    return {
      get matches() {
        return query === targetQuery ? matches : false;
      },
      media: query,
      addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        if (query === targetQuery && typeof listener === "function") {
          listeners.add(listener as (event: MediaQueryListEvent) => void);
        }
      },
      removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        if (query === targetQuery && typeof listener === "function") {
          listeners.delete(listener as (event: MediaQueryListEvent) => void);
        }
      },
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;

  return {
    queries,
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: targetQuery } as MediaQueryListEvent;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    listenerCount() {
      return listeners.size;
    },
    restore() {
      window.matchMedia = original;
    },
  };
}

export function mockDesktopMediaQuery(initialMatches: boolean): MatchMediaMock {
  return mockMatchMedia(DESKTOP_MEDIA_QUERY, initialMatches);
}
