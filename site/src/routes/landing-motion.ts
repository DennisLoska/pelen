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
  scrolled: Accessor<boolean>;
  activeSection: Accessor<string>;
  heroOffscreen: Accessor<boolean>;
  reducedMotion: Accessor<boolean>;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)")?.matches ?? false;
}

/**
 * Coordinates scroll-linked progress bars, hero portal depth expansion, active section
 * tracking, offscreen hero animation pausing, and IntersectionObserver reveals without
 * mutating inherited CSS custom properties on the page root or triggering layout thrashing
 * during scroll frames.
 */
export function createLandingMotion(rootRef: () => HTMLElement | undefined): LandingMotionState {
  const [scrolled, setScrolled] = createSignal(false);
  const [activeSection, setActiveSection] = createSignal<string>(LANDING_SECTIONS[0]!.id);
  const [heroOffscreen, setHeroOffscreen] = createSignal(false);
  const [reducedMotion, setReducedMotion] = createSignal(prefersReducedMotion());

  onMount(() => {
    const root = rootRef();
    if (!root || typeof window === "undefined") return;

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const heroEl = document.getElementById("hero");
    const progressFillX = root.querySelector<HTMLElement>("[data-scroll-progress-x]");
    const progressFillY = root.querySelector<HTMLElement>("[data-scroll-progress-y]");
    const portalBackdrop = root.querySelector<HTMLElement>(".hero-portal-backdrop");
    const constellationEl = root.querySelector<HTMLElement>(".hero-constellation");
    const descentEl = root.querySelector<HTMLElement>(".landing-descent");
    const revealNodes = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));

    const sections = LANDING_SECTIONS.map((meta) => ({
      id: meta.id,
      el: document.getElementById(meta.id),
      top: 0,
    })).filter((entry): entry is { id: string; el: HTMLElement; top: number } => entry.el !== null);

    let vh = window.innerHeight || 1;
    let docHeight = 1;
    let heroCutoff = vh * 1.25;
    let rafId = 0;
    let measureRafId = 0;
    let heroAtRest = false;

    const measureLayout = () => {
      measureRafId = 0;
      vh = window.innerHeight || 1;
      docHeight = Math.max(document.documentElement.scrollHeight - vh, 1);
      const heroRect = heroEl?.getBoundingClientRect();
      heroCutoff = (heroRect ? heroRect.height : vh) + 160;
      const scrollY = window.scrollY || 0;
      for (const section of sections) {
        section.top = section.el.getBoundingClientRect().top + scrollY;
      }
    };

    const revealAllImmediately = () => {
      for (const node of revealNodes) {
        node.classList.add("is-revealed");
      }
    };

    const resetHeroTransforms = () => {
      if (portalBackdrop) portalBackdrop.style.transform = "";
      if (constellationEl) constellationEl.style.transform = "";
      if (descentEl) descentEl.style.opacity = "";
      heroAtRest = false;
    };

    const updateFrame = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      const progress = Math.min(1, Math.max(0, y / docHeight));

      // Direct GPU transform updates on leaf bars: zero SolidJS signal churn per pixel.
      if (progressFillX) progressFillX.style.transform = `scaleX(${progress.toFixed(4)})`;
      if (progressFillY) progressFillY.style.transform = `scaleY(${progress.toFixed(4)})`;

      const isScrolled = y > 14;
      if (scrolled() !== isScrolled) setScrolled(isScrolled);

      // Active chapter lookup using cached layout offsets (zero getBoundingClientRect calls).
      let current = LANDING_SECTIONS[0]!.id;
      const anchor = y + vh * 0.34;
      for (const section of sections) {
        if (section.top <= anchor) {
          current = section.id;
        }
      }
      if (progress > 0.96 && sections.length > 0) {
        current = sections[sections.length - 1]!.id;
      }
      if (activeSection() !== current) setActiveSection(current);

      if (reducedMotion()) {
        resetHeroTransforms();
        return;
      }

      // Skip all hero GPU layer writes once scrolled cleanly below the hero viewport.
      if (y > heroCutoff) {
        if (!heroAtRest) {
          heroAtRest = true;
          if (descentEl) descentEl.style.opacity = "0";
        }
        return;
      }
      heroAtRest = false;

      const heroProgress = Math.min(1, Math.max(0, y / Math.max(vh * 0.95, 480)));
      const heroShift = Math.min(110, y * 0.16);

      // Pure translate3d on HTML wrappers (zero scale() or inner-SVG re-rasterization on scroll).
      if (portalBackdrop) {
        portalBackdrop.style.transform = `translate3d(0, ${heroShift.toFixed(1)}px, 0)`;
      }
      if (constellationEl) {
        constellationEl.style.transform = `translate3d(0, ${(-heroShift * 0.45).toFixed(1)}px, 0)`;
      }
      if (descentEl) {
        descentEl.style.opacity = Math.max(0, 1 - heroProgress * 1.45).toFixed(3);
      }
    };

    const scheduleFrame = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateFrame);
    };

    const scheduleMeasure = () => {
      if (measureRafId !== 0) return;
      measureRafId = window.requestAnimationFrame(() => {
        measureLayout();
        scheduleFrame();
      });
    };

    // Pause hero CSS animations automatically once scrolled offscreen so lower sections run at full speed.
    let heroObserver: IntersectionObserver | null = null;
    if (heroEl && typeof IntersectionObserver !== "undefined") {
      heroObserver = new IntersectionObserver(
        (entries) => {
          const visible = entries.some((entry) => entry.isIntersecting);
          setHeroOffscreen(!visible);
        },
        { rootMargin: "80px 0px 80px 0px", threshold: 0 },
      );
      heroObserver.observe(heroEl);
    }

    let revealObserver: IntersectionObserver | null = null;
    if (reducedMotion() || typeof IntersectionObserver === "undefined") {
      revealAllImmediately();
    } else {
      for (const node of revealNodes) {
        const rect = node.getBoundingClientRect();
        if (rect.top < vh * 0.94) {
          node.classList.add("is-revealed");
        }
      }
      revealObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-revealed");
              revealObserver?.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.08, rootMargin: "0px 0px -4% 0px" },
      );
      for (const node of revealNodes) {
        if (!node.classList.contains("is-revealed")) {
          revealObserver.observe(node);
        }
      }
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(root);
    }

    const onMotionPrefChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
      if (event.matches) {
        revealAllImmediately();
        resetHeroTransforms();
        revealObserver?.disconnect();
        revealObserver = null;
      } else {
        scheduleMeasure();
      }
    };

    if (typeof mediaQuery?.addEventListener === "function") {
      mediaQuery.addEventListener("change", onMotionPrefChange);
    }
    window.addEventListener("scroll", scheduleFrame, { passive: true });
    window.addEventListener("resize", scheduleMeasure, { passive: true });
    measureLayout();
    updateFrame();

    onCleanup(() => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      if (measureRafId !== 0) window.cancelAnimationFrame(measureRafId);
      window.removeEventListener("scroll", scheduleFrame);
      window.removeEventListener("resize", scheduleMeasure);
      if (typeof mediaQuery?.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onMotionPrefChange);
      }
      heroObserver?.disconnect();
      revealObserver?.disconnect();
      resizeObserver?.disconnect();
    });
  });

  return {
    scrolled,
    activeSection,
    heroOffscreen,
    reducedMotion,
  };
}
