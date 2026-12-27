import { createEffect, createSignal, For, onCleanup, onMount } from "solid-js";

type V3 = readonly [number, number, number];
type Edge = readonly [number, number];

export interface SolidMeta {
  readonly id: string;
  readonly numeral: string;
  readonly label: string;
  readonly vertices: readonly V3[];
  readonly edges: readonly Edge[];
  readonly scale: number;
}

const PHI = (1 + Math.sqrt(5)) / 2;
const TAU = Math.PI * 2;

// Full-stage portal coordinate space
const PORTAL_W = 1440;
const PORTAL_H = 900;
const PORTAL_CX = 720;
const PORTAL_CY = 410;

// Zenith 3D polyhedron coordinate space
const ZENITH_SIZE = 320;
const ZENITH_C = 160;

function normalizeVerts(verts: readonly V3[]): readonly V3[] {
  let maxR = 1e-6;
  for (const [x, y, z] of verts) {
    const r = Math.hypot(x, y, z);
    if (r > maxR) maxR = r;
  }
  return verts.map(([x, y, z]) => [x / maxR, y / maxR, z / maxR] as const);
}

function edgesByMinDistance(verts: readonly V3[], tol = 0.02): readonly Edge[] {
  let min = Infinity;
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) {
      const a = verts[i]!;
      const b = verts[j]!;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (d > 1e-6 && d < min) min = d;
    }
  }
  const edges: Edge[] = [];
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) {
      const a = verts[i]!;
      const b = verts[j]!;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (Math.abs(d - min) < tol * min) edges.push([i, j]);
    }
  }
  return edges;
}

function buildMerkaba(): SolidMeta {
  const tetraA: V3[] = [
    [1, 1, 1],
    [-1, -1, 1],
    [-1, 1, -1],
    [1, -1, -1],
  ];
  const tetraB: V3[] = tetraA.map(([x, y, z]) => [-x, -y, -z] as const);
  const vertices = normalizeVerts([...tetraA, ...tetraB]);
  const edges: Edge[] = [];
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      edges.push([i, j], [i + 4, j + 4]);
    }
  }
  return {
    id: "merkaba",
    numeral: "I",
    label: "MERKABA",
    vertices,
    edges,
    scale: 88,
  };
}

function buildIcosahedron(): SolidMeta {
  const raw: V3[] = [];
  for (const s1 of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      raw.push([0, s1, s2 * PHI]);
      raw.push([s1, s2 * PHI, 0]);
      raw.push([s2 * PHI, 0, s1]);
    }
  }
  const vertices = normalizeVerts(raw);
  return {
    id: "icosahedron",
    numeral: "II",
    label: "ICOSAHEDRON",
    vertices,
    edges: edgesByMinDistance(vertices),
    scale: 84,
  };
}

function buildDodecahedron(): SolidMeta {
  const raw: V3[] = [];
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      for (const z of [-1, 1]) {
        raw.push([x, y, z]);
      }
    }
  }
  for (const s1 of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      raw.push([0, s1 / PHI, s2 * PHI]);
      raw.push([s1 / PHI, s2 * PHI, 0]);
      raw.push([s1 * PHI, 0, s2 / PHI]);
    }
  }
  const vertices = normalizeVerts(raw);
  return {
    id: "dodecahedron",
    numeral: "III",
    label: "DODECAHEDRON",
    vertices,
    edges: edgesByMinDistance(vertices),
    scale: 86,
  };
}

export const SACRED_SOLIDS: readonly SolidMeta[] = [
  buildMerkaba(),
  buildIcosahedron(),
  buildDodecahedron(),
];

interface ProjectedEdge {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly opacity: number;
  readonly strokeWidth: number;
}

interface ProjectedVertex {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly opacity: number;
}

function projectSolid(
  solid: SolidMeta,
  rx: number,
  ry: number,
  rz: number,
): { edges: ProjectedEdge[]; vertices: ProjectedVertex[] } {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const focal = 4.1;

  const projected = solid.vertices.map(([x0, y0, z0]) => {
    const x1 = x0 * cz - y0 * sz;
    const y1 = x0 * sz + y0 * cz;
    const z1 = z0;

    const y2 = y1 * cx - z1 * sx;
    const z2 = y1 * sx + z1 * cx;

    const x3 = x1 * cy + z2 * sy;
    const z3 = -x1 * sy + z2 * cy;

    const k = focal / (focal + z3);
    const depth = Math.max(0.24, Math.min(1, (k - 0.72) / 0.56));
    return {
      x: ZENITH_C + x3 * k * solid.scale,
      y: ZENITH_C + y2 * k * solid.scale,
      depth,
    };
  });

  const edges: ProjectedEdge[] = solid.edges.map(([a, b]) => {
    const pa = projected[a]!;
    const pb = projected[b]!;
    const depth = (pa.depth + pb.depth) * 0.5;
    return {
      x1: pa.x,
      y1: pa.y,
      x2: pb.x,
      y2: pb.y,
      opacity: 0.28 + depth * 0.7,
      strokeWidth: 0.9 + depth * 1.0,
    };
  });

  const vertices: ProjectedVertex[] = projected.map((p) => ({
    x: p.x,
    y: p.y,
    r: 1.55 + p.depth * 1.9,
    opacity: 0.36 + p.depth * 0.64,
  }));

  return { edges, vertices };
}

/** Four-point celestial star path centered at (cx, cy). */
function starPath(cx: number, cy: number, outer: number, inner: number): string {
  return [
    `M${cx},${cy - outer}`,
    `L${cx + inner},${cy - inner}`,
    `L${cx + outer},${cy}`,
    `L${cx + inner},${cy + inner}`,
    `L${cx},${cy + outer}`,
    `L${cx - inner},${cy + inner}`,
    `L${cx - outer},${cy}`,
    `L${cx - inner},${cy - inner}Z`,
  ].join(" ");
}

/** Generate sweeping full-stage logarithmic Vortex spiral arms across the entire hero viewport. */
function buildPortalSpirals(): readonly string[] {
  const arms = 6;
  const steps = 54;
  const paths: string[] = [];
  for (let arm = 0; arm < arms; arm++) {
    const baseAngle = (arm / arms) * TAU;
    const segments: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const r = 680 * Math.pow(0.085, t);
      const theta = baseAngle + t * Math.PI * 2.25;
      const x = PORTAL_CX + Math.cos(theta) * r;
      const y = PORTAL_CY + Math.sin(theta) * r;
      segments.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    paths.push(segments.join(" "));
  }
  return paths;
}

/** Generate concentric recursive golden-ratio rotated squares forming a deep fractal vortex tunnel. */
function buildPortalFractalTunnel(): readonly { readonly points: string; readonly opacity: number }[] {
  const layers = 9;
  const result: { readonly points: string; readonly opacity: number }[] = [];
  let r = 620;
  let angle = Math.PI / 4;
  for (let i = 0; i < layers; i++) {
    const pts: string[] = [];
    for (let corner = 0; corner < 4; corner++) {
      const a = angle + (corner * Math.PI) / 2;
      pts.push(`${(PORTAL_CX + Math.cos(a) * r).toFixed(1)},${(PORTAL_CY + Math.sin(a) * r).toFixed(1)}`);
    }
    result.push({ points: pts.join(" "), opacity: 0.065 + (i / layers) * 0.14 });
    r *= 0.805;
    angle += Math.PI / 15;
  }
  return result;
}

/** Generate 96 engraved outer astrolabe ticks spanning the wide celestial ring. */
function buildOuterAstrolabeTicks(innerR: number): readonly {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly major: boolean;
}[] {
  return Array.from({ length: 96 }, (_, i) => {
    const a = (i / 96) * TAU - Math.PI / 2;
    const major = i % 8 === 0;
    const outerR = innerR + (major ? 18 : 7);
    return {
      x1: Number((PORTAL_CX + Math.cos(a) * innerR).toFixed(1)),
      y1: Number((PORTAL_CY + Math.sin(a) * innerR).toFixed(1)),
      x2: Number((PORTAL_CX + Math.cos(a) * outerR).toFixed(1)),
      y2: Number((PORTAL_CY + Math.sin(a) * outerR).toFixed(1)),
      major,
    };
  });
}

/** Generate Flower-of-Life petal circles around the Zenith polyhedron core. */
function buildSeedPetals(cx: number, cy: number, radius: number): readonly { readonly cx: number; readonly cy: number }[] {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * TAU - Math.PI / 2;
    return {
      cx: Number((cx + Math.cos(a) * radius).toFixed(1)),
      cy: Number((cy + Math.sin(a) * radius).toFixed(1)),
    };
  });
}

/** Generate an {8/3} sacred octagram around (cx, cy). */
function buildOctagram(cx: number, cy: number, radius: number): string {
  const n = 8;
  const step = 3;
  const pts: string[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((i * step) / n) * TAU - Math.PI / 2;
    pts.push(`${(cx + Math.cos(a) * radius).toFixed(1)},${(cy + Math.sin(a) * radius).toFixed(1)}`);
  }
  return pts.join(" ");
}

/** Generate 36 engraved ticks for the zenith polyhedron ring. */
function buildZenithTicks(innerR: number): readonly {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly major: boolean;
}[] {
  return Array.from({ length: 36 }, (_, i) => {
    const a = (i / 36) * TAU - Math.PI / 2;
    const major = i % 3 === 0;
    const outerR = innerR + (major ? 10 : 4.5);
    return {
      x1: Number((ZENITH_C + Math.cos(a) * innerR).toFixed(1)),
      y1: Number((ZENITH_C + Math.sin(a) * innerR).toFixed(1)),
      x2: Number((ZENITH_C + Math.cos(a) * outerR).toFixed(1)),
      y2: Number((ZENITH_C + Math.sin(a) * outerR).toFixed(1)),
      major,
    };
  });
}

const PORTAL_SPIRALS = buildPortalSpirals();
const PORTAL_FRACTALS = buildPortalFractalTunnel();
const OUTER_TICKS = buildOuterAstrolabeTicks(472);
const ZENITH_PETALS = buildSeedPetals(ZENITH_C, ZENITH_C, 54);
const ZENITH_OCTAGRAM = buildOctagram(ZENITH_C, ZENITH_C, 122);
const ZENITH_TICKS = buildZenithTicks(136);

// Outer-margin celestial star beacons strictly framing the hero outside the central reading column
const PORTAL_STARS = [
  { x: 148, y: 152, size: 13, delay: "0.2s", accent: true },
  { x: 242, y: 292, size: 7.5, delay: "1.6s", accent: false },
  { x: 112, y: 520, size: 9.5, delay: "2.4s", accent: false },
  { x: 214, y: 718, size: 12, delay: "0.9s", accent: true },
  { x: 1292, y: 158, size: 13, delay: "0.5s", accent: true },
  { x: 1196, y: 312, size: 8, delay: "2.1s", accent: false },
  { x: 1326, y: 536, size: 10, delay: "1.3s", accent: false },
  { x: 1222, y: 726, size: 12, delay: "2.8s", accent: true },
  { x: 382, y: 112, size: 6.5, delay: "1.1s", accent: false },
  { x: 1058, y: 112, size: 6.5, delay: "1.9s", accent: false },
] as const;

const PORTAL_DIAMONDS = [
  { x: 176, y: 386, r: 12, delay: "0.6s" },
  { x: 1264, y: 392, r: 12, delay: "1.8s" },
  { x: 294, y: 618, r: 9, delay: "2.5s" },
  { x: 1146, y: 618, r: 9, delay: "1.2s" },
] as const;

/**
 * Monumental full-viewport Sacred-Geometry Vortex Portal spanning the entire single-column hero.
 * Expands and counter-rotates smoothly as the user scrolls down through the portal.
 */
export function HeroPortalBackdrop() {
  return (
    <div class="hero-portal-backdrop" aria-hidden="true">
      <div class="hero-portal-glow hero-portal-glow--core" />
      <div class="hero-portal-glow hero-portal-glow--outer" />

      <svg
        class="hero-portal-svg"
        viewBox={`0 0 ${PORTAL_W} ${PORTAL_H}`}
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <radialGradient id="pelen-portal-veil" cx="50%" cy="46%" r="50%">
            <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.16" />
            <stop offset="48%" stop-color="var(--chart-3, var(--info))" stop-opacity="0.07" />
            <stop offset="100%" stop-color="var(--background)" stop-opacity="0" />
          </radialGradient>

          <linearGradient id="pelen-portal-spiral" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.82" />
            <stop offset="55%" stop-color="var(--info, var(--primary))" stop-opacity="0.45" />
            <stop offset="100%" stop-color="var(--chart-3, var(--primary))" stop-opacity="0.06" />
          </linearGradient>
        </defs>

        <circle cx={PORTAL_CX} cy={PORTAL_CY} r="640" fill="url(#pelen-portal-veil)" />

        {/* Architectural cardinal meridian & horizon hairlines */}
        <g stroke="var(--border)" stroke-width="0.9" opacity="0.48">
          <line x1={PORTAL_CX} y1="0" x2={PORTAL_CX} y2={PORTAL_H} stroke-dasharray="3 9" />
          <line x1="0" y1={PORTAL_CY} x2={PORTAL_W} y2={PORTAL_CY} stroke-dasharray="3 9" />
        </g>

        {/* Scroll-coupled expanding portal assembly */}
        <g class="portal-scroll-zoom">
          {/* Outer celestial astrolabe ring & 96 engraved ticks */}
          <g class="portal-spin-cw">
            <circle
              cx={PORTAL_CX}
              cy={PORTAL_CY}
              r="538"
              fill="none"
              stroke="var(--border)"
              stroke-width="1"
              stroke-dasharray="2 10"
              opacity="0.65"
            />
            <circle
              cx={PORTAL_CX}
              cy={PORTAL_CY}
              r="472"
              fill="none"
              stroke="var(--primary)"
              stroke-width="1"
              opacity="0.32"
            />
            <circle
              cx={PORTAL_CX}
              cy={PORTAL_CY}
              r="360"
              fill="none"
              stroke="var(--info, var(--primary))"
              stroke-width="0.9"
              stroke-dasharray="6 10"
              opacity="0.28"
            />
            <For each={OUTER_TICKS}>
              {(tick) => (
                <line
                  x1={tick.x1}
                  y1={tick.y1}
                  x2={tick.x2}
                  y2={tick.y2}
                  stroke={tick.major ? "var(--primary)" : "var(--muted-foreground)"}
                  stroke-width={tick.major ? "1.45" : "0.85"}
                  opacity={tick.major ? "0.6" : "0.26"}
                />
              )}
            </For>
          </g>

          {/* Tilted astronomical orbital ellipses sweeping across the full canvas */}
          <g opacity="0.34">
            <ellipse
              cx={PORTAL_CX}
              cy={PORTAL_CY}
              rx="615"
              ry="205"
              transform={`rotate(-18 ${PORTAL_CX} ${PORTAL_CY})`}
              fill="none"
              stroke="var(--primary)"
              stroke-width="1"
              stroke-dasharray="5 9"
            />
            <ellipse
              cx={PORTAL_CX}
              cy={PORTAL_CY}
              rx="615"
              ry="205"
              transform={`rotate(18 ${PORTAL_CX} ${PORTAL_CY})`}
              fill="none"
              stroke="var(--info, var(--primary))"
              stroke-width="0.95"
              stroke-dasharray="2 10"
              opacity="0.78"
            />
          </g>

          {/* 6 sweeping logarithmic Vortex spiral arms with animated starlight pulses */}
          <g class="portal-spin-ccw">
            <For each={PORTAL_SPIRALS}>
              {(d, i) => (
                <>
                  <path
                    d={d}
                    fill="none"
                    stroke="url(#pelen-portal-spiral)"
                    stroke-width="1.25"
                    stroke-linecap="round"
                    opacity="0.38"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--primary)"
                    stroke-width="1.9"
                    stroke-linecap="round"
                    stroke-dasharray="18 76"
                    class="geo-spiral-pulse"
                    style={{ "animation-delay": `${-i() * 0.9}s` }}
                    opacity="0.68"
                  />
                </>
              )}
            </For>
          </g>

          {/* Recursive golden-ratio fractal tunnel converging into the core */}
          <g class="portal-fractal-spin">
            <For each={PORTAL_FRACTALS}>
              {(sq) => (
                <polygon
                  points={sq.points}
                  fill="none"
                  stroke="var(--primary)"
                  stroke-width="0.95"
                  opacity={sq.opacity}
                />
              )}
            </For>
          </g>
        </g>

        {/* Outer constellation 4-point star beacons & nested hollow prism diamonds */}
        <g>
          <For each={PORTAL_STARS}>
            {(star) => (
              <path
                d={starPath(star.x, star.y, star.size, star.size * 0.22)}
                fill={star.accent ? "var(--primary)" : "var(--foreground)"}
                class="geo-twinkle-star"
                style={{ "animation-delay": star.delay }}
              />
            )}
          </For>
          <For each={PORTAL_DIAMONDS}>
            {(dia) => (
              <g class="geo-twinkle-star" style={{ "animation-delay": dia.delay }}>
                <polygon
                  points={`${dia.x},${dia.y - dia.r} ${dia.x + dia.r * 0.78},${dia.y} ${dia.x},${dia.y + dia.r} ${dia.x - dia.r * 0.78},${dia.y}`}
                  fill="none"
                  stroke="var(--info, var(--primary))"
                  stroke-width="1.1"
                  opacity="0.6"
                />
                <polygon
                  points={`${dia.x},${dia.y - dia.r * 0.52} ${dia.x + dia.r * 0.4},${dia.y} ${dia.x},${dia.y + dia.r * 0.52} ${dia.x - dia.r * 0.4},${dia.y}`}
                  fill="none"
                  stroke="var(--primary)"
                  stroke-width="0.9"
                  opacity="0.55"
                />
              </g>
            )}
          </For>
        </g>
      </svg>

      {/* Soft radial sanctuary scrim right behind the central typography so legibility stays crisp */}
      <div class="hero-sanctuary-scrim" />
    </div>
  );
}

/**
 * Centered Zenith Sculpture crowning the single-column hero: live 3D perspective-projected
 * wireframe Merkaba / Icosahedron / Dodecahedron inside Flower-of-Life & octagram filigree.
 */
export function HeroZenithPolyhedron(props: {
  solidIdx: number;
  onCycle: () => void;
}) {
  const currentSolid = () => SACRED_SOLIDS[props.solidIdx % SACRED_SOLIDS.length]!;
  const [frame, setFrame] = createSignal(projectSolid(currentSolid(), 0.44, 0.62, 0.16));
  let hostEl: HTMLDivElement | undefined;

  createEffect(() => {
    setFrame(projectSolid(currentSolid(), 0.44, 0.62, 0.16));
  });

  onMount(() => {
    if (typeof window === "undefined") return;

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    let reduced = mediaQuery?.matches ?? false;
    let rx = 0.44;
    let ry = 0.62;
    let rz = 0.16;
    let targetTiltX = 0;
    let targetTiltY = 0;
    let tiltX = 0;
    let tiltY = 0;
    let inView = true;
    let rafId = 0;
    let lastTs = performance.now();

    const drawStatic = () => {
      setFrame(projectSolid(currentSolid(), 0.44, 0.62, 0.16));
    };

    const tick = (now: number) => {
      rafId = 0;
      if (reduced || !inView || document.visibilityState === "hidden") return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const scrollFactor = (window.scrollY || 0) * 0.0026;
      rx += dt * 0.26;
      ry += dt * 0.4;
      rz += dt * 0.1;

      tiltX += (targetTiltX - tiltX) * Math.min(1, dt * 4.5);
      tiltY += (targetTiltY - tiltY) * Math.min(1, dt * 4.5);

      setFrame(
        projectSolid(
          currentSolid(),
          rx + tiltY * 0.48 + scrollFactor * 0.65,
          ry + tiltX * 0.58 + scrollFactor,
          rz,
        ),
      );
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (reduced || !inView || document.visibilityState === "hidden" || rafId !== 0) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (reduced) return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetTiltX = (event.clientX / w - 0.5) * 2;
      targetTiltY = (event.clientY / h - 0.5) * 2;
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") stopLoop();
      else startLoop();
    };

    const onMotionPref = (event: MediaQueryListEvent) => {
      reduced = event.matches;
      if (reduced) {
        stopLoop();
        drawStatic();
      } else {
        startLoop();
      }
    };

    let io: IntersectionObserver | null = null;
    if (hostEl && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver(
        (entries) => {
          inView = entries.some((entry) => entry.isIntersecting);
          if (inView) startLoop();
          else stopLoop();
        },
        { threshold: 0.02 },
      );
      io.observe(hostEl);
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    mediaQuery?.addEventListener("change", onMotionPref);

    if (reduced) drawStatic();
    else startLoop();

    onCleanup(() => {
      stopLoop();
      io?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      mediaQuery?.removeEventListener("change", onMotionPref);
    });
  });

  return (
    <div ref={(el) => { hostEl = el; }} class="hero-zenith">
      <button
        type="button"
        class="hero-zenith-trigger"
        onClick={() => props.onCycle()}
        aria-label={`Morph sacred geometry solid (current: ${currentSolid().label})`}
        title={`Click to morph solid (${currentSolid().numeral} · ${currentSolid().label})`}
      >
        <svg
          class="hero-zenith-svg"
          viewBox={`0 0 ${ZENITH_SIZE} ${ZENITH_SIZE}`}
          role="img"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="pelen-zenith-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.32" />
              <stop offset="46%" stop-color="var(--chart-3, var(--info))" stop-opacity="0.11" />
              <stop offset="100%" stop-color="var(--primary)" stop-opacity="0" />
            </radialGradient>

            <filter id="pelen-zenith-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <circle cx={ZENITH_C} cy={ZENITH_C} r="146" fill="url(#pelen-zenith-halo)" />

          {/* Counter-rotating engraved zenith dial */}
          <g class="zenith-ring-cw">
            <circle
              cx={ZENITH_C}
              cy={ZENITH_C}
              r="136"
              fill="none"
              stroke="var(--primary)"
              stroke-width="1"
              opacity="0.45"
            />
            <For each={ZENITH_TICKS}>
              {(tick) => (
                <line
                  x1={tick.x1}
                  y1={tick.y1}
                  x2={tick.x2}
                  y2={tick.y2}
                  stroke={tick.major ? "var(--primary)" : "var(--muted-foreground)"}
                  stroke-width={tick.major ? "1.35" : "0.85"}
                  opacity={tick.major ? "0.75" : "0.35"}
                />
              )}
            </For>
          </g>

          {/* Sacred geometry octagram {8/3} & Seed-of-Life petals */}
          <g class="zenith-sigil-ccw">
            <polygon
              points={ZENITH_OCTAGRAM}
              fill="none"
              stroke="var(--foreground)"
              stroke-width="0.95"
              opacity="0.24"
            />
            <For each={ZENITH_PETALS}>
              {(petal) => (
                <circle
                  cx={petal.cx}
                  cy={petal.cy}
                  r="54"
                  fill="none"
                  stroke="var(--primary)"
                  stroke-width="0.85"
                  opacity="0.26"
                />
              )}
            </For>
          </g>

          {/* Live 3D perspective-projected wireframe polyhedron */}
          <g class="geo-polyhedron">
            <g filter="url(#pelen-zenith-glow)" opacity="0.62">
              <For each={frame().edges}>
                {(edge) => (
                  <line
                    x1={edge.x1.toFixed(1)}
                    y1={edge.y1.toFixed(1)}
                    x2={edge.x2.toFixed(1)}
                    y2={edge.y2.toFixed(1)}
                    stroke="var(--primary)"
                    stroke-width={(edge.strokeWidth * 2.2).toFixed(2)}
                    stroke-linecap="round"
                    opacity={(edge.opacity * 0.48).toFixed(2)}
                  />
                )}
              </For>
            </g>
            <g>
              <For each={frame().edges}>
                {(edge) => (
                  <line
                    x1={edge.x1.toFixed(1)}
                    y1={edge.y1.toFixed(1)}
                    x2={edge.x2.toFixed(1)}
                    y2={edge.y2.toFixed(1)}
                    stroke="var(--foreground)"
                    stroke-width={edge.strokeWidth.toFixed(2)}
                    stroke-linecap="round"
                    opacity={edge.opacity.toFixed(2)}
                  />
                )}
              </For>
            </g>
            <g>
              <For each={frame().vertices}>
                {(v) => (
                  <circle
                    cx={v.x.toFixed(1)}
                    cy={v.y.toFixed(1)}
                    r={v.r.toFixed(2)}
                    fill="var(--primary)"
                    stroke="var(--foreground)"
                    stroke-width="0.8"
                    opacity={v.opacity.toFixed(2)}
                  />
                )}
              </For>
            </g>
            <path
              d={starPath(ZENITH_C, ZENITH_C, 11, 2.6)}
              fill="var(--primary)"
              class="geo-core-star"
            />
            <circle cx={ZENITH_C} cy={ZENITH_C} r="2.3" fill="var(--background)" />
          </g>

          {/* Cardinal star points on zenith ring */}
          <path d={starPath(ZENITH_C, 16, 7.5, 1.7)} fill="var(--primary)" class="geo-twinkle-star" />
          <path d={starPath(ZENITH_C, 304, 6.5, 1.5)} fill="var(--foreground)" class="geo-twinkle-star" style={{ "animation-delay": "1.3s" }} />
          <path d={starPath(16, ZENITH_C, 6.5, 1.5)} fill="var(--foreground)" class="geo-twinkle-star" style={{ "animation-delay": "0.7s" }} />
          <path d={starPath(304, ZENITH_C, 7.5, 1.7)} fill="var(--primary)" class="geo-twinkle-star" style={{ "animation-delay": "2.1s" }} />
        </svg>
      </button>
    </div>
  );
}

/**
 * Delicate geometric horizon sigil bridging sections cleanly.
 */
export function SectionSigilDivider() {
  return (
    <div class="landing-sigil-divider" aria-hidden="true">
      <span class="landing-sigil-line" />
      <svg viewBox="0 0 36 20" width="36" height="20">
        <polygon points="18,2 25,10 18,18 11,10" fill="none" stroke="currentColor" stroke-width="1.15" opacity="0.55" />
        <path d={starPath(18, 10, 5.5, 1.3)} fill="var(--primary)" />
      </svg>
      <span class="landing-sigil-line" />
    </div>
  );
}
