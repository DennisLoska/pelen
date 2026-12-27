import { createSignal, onCleanup, onMount, type Accessor } from "solid-js";

export interface LandingSectionMeta {
  readonly id: string;
  readonly index: string;
  readonly label: string;
}

export const LANDING_SECTIONS: readonly LandingSectionMeta[] = [
  { id: "hero", index: "00", label: "Overview" },
  { id: "workbench", index: "01", label: "Live workbench" },
  { id: "themes", index: "02", label: "Themes" },
  { id: "starter", index: "03", label: "Starter" },
  { id: "architecture", index: "04", label: "Architecture" },
  { id: "modules", index: "05", label: "Modules" },
  { id: "install", index: "06", label: "Install" },
];

export interface LandingMotionState {
  scrollProgress: Accessor<number>;
  scrolled: Accessor<boolean>;
  activeSection: Accessor<string>;
  reducedMotion: Accessor<boolean>;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Coordinates scroll-linked vertical progress, hero portal depth expansion,
 * bidirectional parallax offsets, active section tracking, and IntersectionObserver
 * reveals for the standalone landing page. Disables cleanly under reduced motion.
 */
export function createLandingMotion(rootRef: () => HTMLElement | undefined): LandingMotionState {
  const [scrollProgress, setScrollProgress] = createSignal(0);
  const [scrolled, setScrolled] = createSignal(false);
  const [activeSection, setActiveSection] = createSignal<string>(LANDING_SECTIONS[0]!.id);
  const [reducedMotion, setReducedMotion] = createSignal(prefersReducedMotion());

  onMount(() => {
    const root = rootRef();
    if (!root || typeof window === "undefined") return;

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const revealNodes = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));
    const parallaxNodes = Array.from(root.querySelectorAll<HTMLElement>("[data-parallax]"));
    const sectionNodes = LANDING_SECTIONS.map((meta) => ({
      id: meta.id,
      el: document.getElementById(meta.id),
    })).filter((entry): entry is { id: string; el: HTMLElement } => entry.el !== null);

    let rafId = 0;

    const revealAllImmediately = () => {
      for (const node of revealNodes) {
        node.classList.add("is-revealed");
      }
    };

    const resetParallax = () => {
      root.style.setProperty("--hero-parallax", "0px");
      root.style.setProperty("--hero-progress", "0");
      root.style.setProperty("--scroll-deg", "0deg");
      for (const node of parallaxNodes) {
        node.style.setProperty("--p-y", "0px");
      }
    };

    const updateFrame = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      const vh = window.innerHeight || 1;
      const docHeight = Math.max(document.documentElement.scrollHeight - vh, 1);
      const progress = Math.min(1, Math.max(0, y / docHeight));

      setScrollProgress(progress);
      setScrolled(y > 14);
      root.style.setProperty("--scroll-progress", progress.toFixed(4));

      // Active chapter tracking for the vertical progress spine.
      let current = LANDING_SECTIONS[0]!.id;
      const anchor = vh * 0.34;
      for (const section of sectionNodes) {
        const rect = section.el.getBoundingClientRect();
        if (rect.top <= anchor) {
          current = section.id;
        }
      }
      if (progress > 0.96 && sectionNodes.length > 0) {
        current = sectionNodes[sectionNodes.length - 1]!.id;
      }
      setActiveSection(current);

      if (reducedMotion()) {
        resetParallax();
        return;
      }

      // Hero portal depth expansion (0 at top -> 1 after scrolling one viewport height).
      const heroProgress = Math.min(1, Math.max(0, y / Math.max(vh * 0.95, 480)));
      const heroShift = Math.min(110, y * 0.16);
      const scrollDeg = Math.min(54, y * 0.048);
      root.style.setProperty("--hero-progress", heroProgress.toFixed(4));
      root.style.setProperty("--hero-parallax", `${heroShift.toFixed(1)}px`);
      root.style.setProperty("--scroll-deg", `${scrollDeg.toFixed(2)}deg`);

      // Continuous bidirectional scroll parallax for elements carrying data-parallax="<maxPx>".
      const center = vh * 0.5;
      for (const node of parallaxNodes) {
        const strength = Number(node.dataset.parallax ?? "0");
        if (!Number.isFinite(strength) || strength === 0) continue;
        const rect = node.getBoundingClientRect();
        if (rect.bottom < -120 || rect.top > vh + 120) continue;
        const nodeCenter = rect.top + rect.height * 0.5;
        const normalized = Math.max(-1, Math.min(1, (nodeCenter - center) / vh));
        const shift = normalized * strength;
        node.style.setProperty("--p-y", `${shift.toFixed(1)}px`);
      }
    };

    const scheduleFrame = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateFrame);
    };

    let observer: IntersectionObserver | null = null;
    if (reducedMotion() || typeof IntersectionObserver === "undefined") {
      revealAllImmediately();
    } else {
      const vh = window.innerHeight || 900;
      for (const node of revealNodes) {
        const rect = node.getBoundingClientRect();
        if (rect.top < vh * 0.94) {
          node.classList.add("is-revealed");
        }
      }
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-revealed");
              observer?.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.08, rootMargin: "0px 0px -4% 0px" },
      );
      for (const node of revealNodes) {
        if (!node.classList.contains("is-revealed")) {
          observer.observe(node);
        }
      }
    }

    const onMotionPrefChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
      if (event.matches) {
        revealAllImmediately();
        resetParallax();
        observer?.disconnect();
        observer = null;
      } else {
        scheduleFrame();
      }
    };

    mediaQuery?.addEventListener("change", onMotionPrefChange);
    window.addEventListener("scroll", scheduleFrame, { passive: true });
    window.addEventListener("resize", scheduleFrame, { passive: true });
    updateFrame();

    onCleanup(() => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", scheduleFrame);
      window.removeEventListener("resize", scheduleFrame);
      mediaQuery?.removeEventListener("change", onMotionPrefChange);
      observer?.disconnect();
    });
  });

  return {
    scrollProgress,
    scrolled,
    activeSection,
    reducedMotion,
  };
}
