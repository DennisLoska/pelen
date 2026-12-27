import { getTheme, setTheme, subscribeTheme, THEMES, type ThemeId } from "@pelen/kit/themes";
import { IconCheck, IconLock, IconRefresh, IconSparkles } from "@pelen/kit/ui";
import { createSignal, For, onCleanup, onMount } from "solid-js";
import { assetUrl } from "../lib/site";

type RouteStatus = "streaming" | "cooldown" | "standby";

interface LadderRoute {
  readonly id: string;
  readonly step: string;
  readonly provider: string;
  readonly model: string;
  readonly iconKind: "openai" | "claude" | "gemini";
  readonly latency: string;
}

const ROUTES: readonly LadderRoute[] = [
  {
    id: "openai",
    step: "01",
    provider: "openai",
    model: "gpt-6.2-sol",
    iconKind: "openai",
    latency: "42ms TTFT",
  },
  {
    id: "anthropic",
    step: "02",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    iconKind: "claude",
    latency: "58ms TTFT",
  },
  {
    id: "gemini",
    step: "03",
    provider: "gemini",
    model: "gemini-4-hydrogen",
    iconKind: "gemini",
    latency: "51ms TTFT",
  },
];

const HERO_THEMES: readonly ThemeId[] = [
  "matte-black",
  "tokyo-night",
  "lothendil",
  "catppuccin",
  "light",
  "parchment",
];

const heroThemeList = HERO_THEMES.flatMap((id) => {
  const found = THEMES.find((theme) => theme.id === id);
  return found ? [found] : [];
});

interface ScenarioSnapshot {
  readonly activeIndex: 0 | 1 | 2;
  readonly summary: string;
  readonly actionLabel: string;
  readonly sseEvent: string;
  readonly ssePayload: string;
  readonly deltaText: string;
  readonly usageLine: string;
}

const SCENARIOS: readonly ScenarioSnapshot[] = [
  {
    activeIndex: 0,
    summary: "Primary route healthy",
    actionLabel: "Simulate 429",
    sseEvent: "route.selected",
    ssePayload: '{ provider: "openai", model: "gpt-6.2-sol", try: 1 }',
    deltaText: "Streaming on OpenAI with Anthropic and Gemini standing by.",
    usageLine: "tokens: 184 · cooldowns: 0 · 42ms",
  },
  {
    activeIndex: 1,
    summary: "Auto-failover active",
    actionLabel: "Failover again",
    sseEvent: "route.fallback",
    ssePayload: '{ from: "openai", status: 429, to: "anthropic", ttl: "30s" }',
    deltaText: "OpenAI hit 429; cooled down 30s and resumed seamlessly on Claude.",
    usageLine: "tokens: 212 · skipped: openai · 58ms",
  },
  {
    activeIndex: 2,
    summary: "Tier-3 fallback active",
    actionLabel: "Reset ladder",
    sseEvent: "route.fallback",
    ssePayload: '{ from: "anthropic", status: 429, to: "gemini", ttl: "30s" }',
    deltaText: "Two routes in cooldown; Gemini took over with zero dropped tokens.",
    usageLine: "tokens: 196 · skipped: 2 · 51ms",
  },
];

function statusFor(index: number, activeIndex: number): RouteStatus {
  if (index < activeIndex) return "cooldown";
  if (index === activeIndex) return "streaming";
  return "standby";
}

function badgeLabel(status: RouteStatus): string {
  switch (status) {
    case "cooldown":
      return "429 · 30s cooldown";
    case "streaming":
      return "200 OK · streaming";
    case "standby":
      return "standby";
  }
}

export function LandingHeroConsole() {
  // Start in state 1 (active failover) so the first paint immediately conveys Pelen's signature routing story.
  const [scenarioIdx, setScenarioIdx] = createSignal<0 | 1 | 2>(1);
  const [userInteracted, setUserInteracted] = createSignal(false);
  const [hovered, setHovered] = createSignal(false);
  const [activeTheme, setActiveTheme] = createSignal<ThemeId>(getTheme().resolved);

  onMount(() => {
    setActiveTheme(getTheme().resolved);
    const stopTheme = subscribeTheme(() => setActiveTheme(getTheme().resolved));

    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let timer: ReturnType<typeof setInterval> | undefined;
    if (!reduced) {
      timer = setInterval(() => {
        if (userInteracted() || hovered()) return;
        setScenarioIdx((prev) => (prev === 1 ? 0 : 1));
      }, 6500);
    }

    onCleanup(() => {
      stopTheme();
      if (timer !== undefined) clearInterval(timer);
    });
  });

  const scenario = () => SCENARIOS[scenarioIdx()]!;
  const activeThemeLabel = () =>
    THEMES.find((theme) => theme.id === activeTheme())?.label ?? activeTheme();

  function stepScenario() {
    setUserInteracted(true);
    setScenarioIdx((prev) => ((prev + 1) % 3) as 0 | 1 | 2);
  }

  function selectRoute(index: number) {
    setUserInteracted(true);
    setScenarioIdx(index as 0 | 1 | 2);
  }

  return (
    <div
      class="hero-stage"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div class="hero-callout hero-callout--top" data-parallax="-8" aria-hidden="true">
        <span class="hero-callout-dot" />
        <span>SSE v1 · 0 dropped turns</span>
      </div>

      <div class="hero-console" data-parallax="8">
        <div class="hero-console-chrome">
          <div class="hero-console-title">
            <span class="hero-console-pulse" aria-hidden="true" />
            <span class="hero-console-path">@pelen/kit/ai</span>
            <span class="hero-console-sep" aria-hidden="true">/</span>
            <span class="hero-console-state">{scenario().summary}</span>
          </div>
          <button
            type="button"
            class="hero-sim-button"
            onClick={stepScenario}
          >
            <IconRefresh size={12} />
            <span>{scenario().actionLabel}</span>
          </button>
        </div>

        <div class="hero-ladder" role="group" aria-label="Interactive fallback ladder preview">
          <div class="hero-ladder-header">
            <span>Fallback ladder</span>
            <span>Click any route to test failover</span>
          </div>

          <div class="hero-ladder-body">
            <div
              class={`hero-ladder-rail hero-ladder-rail--step-${scenario().activeIndex}`}
              aria-hidden="true"
            >
              <span class="hero-rail-track" />
              <span class="hero-rail-beam" />
            </div>

            <div class="hero-ladder-rows">
              <For each={ROUTES}>
                {(route, idx) => {
                  const status = () => statusFor(idx(), scenario().activeIndex);
                  return (
                    <button
                      type="button"
                      class={`hero-route hero-route--${status()}`}
                      aria-pressed={status() === "streaming"}
                      onClick={() => selectRoute(idx())}
                    >
                      <span class="hero-route-step">{route.step}</span>
                      <span class={`hero-route-mark hero-route-mark--${route.iconKind}`} aria-hidden="true">
                        {route.iconKind === "openai" && (
                          <img src={assetUrl("images/technology/openai.svg")} width={16} height={16} alt="" />
                        )}
                        {route.iconKind === "claude" && (
                          <img src={assetUrl("images/technology/claude.svg")} width={16} height={16} alt="" />
                        )}
                        {route.iconKind === "gemini" && <IconSparkles size={15} />}
                      </span>
                      <span class="hero-route-info">
                        <span class="hero-route-provider">{route.provider}</span>
                        <code class="hero-route-model">{route.model}</code>
                      </span>
                      <span class={`hero-route-pill hero-route-pill--${status()}`}>
                        <span class="hero-route-pill-dot" aria-hidden="true" />
                        {badgeLabel(status())}
                      </span>
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        </div>

        <div class="hero-stream" aria-live="polite">
          <div class="hero-stream-bar">
            <span class="hero-stream-label">Chat Protocol SSE</span>
            <span class="hero-stream-meta">{scenario().usageLine}</span>
          </div>
          <div class="hero-stream-lines">
            <div class="hero-stream-line">
              <span class="hero-tok-k">event:</span>{" "}
              <span class="hero-tok-f">{scenario().sseEvent}</span>
            </div>
            <div class="hero-stream-line hero-stream-payload">
              <span class="hero-tok-k">data:</span>{" "}
              <span class="hero-tok-s">{scenario().ssePayload}</span>
            </div>
            <div class="hero-stream-line hero-stream-reply">
              <span class="hero-tok-k">delta:</span>{" "}
              <span class="hero-tok-fg">
                "{scenario().deltaText}"
                <span class="hero-cursor" aria-hidden="true" />
              </span>
            </div>
          </div>
        </div>

        <div class="hero-console-footer">
          <span class="hero-console-theme-label">
            Theme: <strong>{activeThemeLabel()}</strong>
          </span>
          <div class="hero-swatch-row" role="group" aria-label="Quick theme switcher">
            <For each={heroThemeList}>
              {(theme) => {
                const isSelected = () => activeTheme() === theme.id;
                return (
                  <button
                    type="button"
                    class="hero-swatch-dot"
                    classList={{ "is-selected": isSelected() }}
                    aria-label={`Switch theme to ${theme.label}`}
                    aria-pressed={isSelected()}
                    title={theme.label}
                    onClick={() => setTheme(theme.id)}
                  >
                    <span
                      class="hero-swatch-fill"
                      style={{
                        background: `linear-gradient(135deg, ${theme.swatches[0]} 48%, ${theme.swatches[2]} 52%)`,
                      }}
                    >
                      {isSelected() && <IconCheck size={10} />}
                    </span>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </div>

      <div class="hero-callout hero-callout--bottom" data-parallax="8" aria-hidden="true">
        <IconLock size={12} />
        <span>Server-only API keys · 0 bundle leaks</span>
      </div>
    </div>
  );
}
