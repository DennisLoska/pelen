import { createSignal, For, onCleanup, onMount } from "solid-js";

type V3 = readonly [number, number, number];
type Edge = readonly [number, number];

interface SolidDefinition {
  readonly id: string;
  readonly label: string;
  readonly vertices: readonly V3[];
  readonly edges: readonly Edge[];
  readonly scale: number;
}

const PHI = (1 + Math.sqrt(5)) / 2;
const TAU = Math.PI * 2;
const CENTER = 260;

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

function buildIcosahedron(): SolidDefinition {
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
    label: "Icosahedron",
    vertices,
    edges: edgesByMinDistance(vertices),
    scale: 112,
  };
}

function buildMerkaba(): SolidDefinition {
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
    label: "Merkaba",
    vertices,
    edges,
    scale: 118,
  };
}

function buildDodecahedron(): SolidDefinition {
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
    label: "Dodecahedron",
    vertices,
    edges: edgesByMinDistance(vertices),
    scale: 114,
  };
}

const SOLIDS: readonly SolidDefinition[] = [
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
  solid: SolidDefinition,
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
  const focal = 4.2;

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
      x: CENTER + x3 * k * solid.scale,
      y: CENTER + y2 * k * solid.scale,
      k,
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
      opacity: 0.25 + depth * 0.72,
      strokeWidth: 0.95 + depth * 1.05,
    };
  });

  const vertices: ProjectedVertex[] = projected.map((p) => ({
    x: p.x,
    y: p.y,
    r: 1.7 + p.depth * 2.1,
    opacity: 0.35 + p.depth * 0.65,
  }));

  return { edges, vertices };
}

/** Generate 4 logarithmic golden-ratio spiral arms curving gracefully into the center void. */
function buildVortexSpirals(): readonly string[] {
  const arms = 4;
  const steps = 44;
  const paths: string[] = [];
  for (let arm = 0; arm < arms; arm++) {
    const baseAngle = (arm / arms) * TAU;
    const segments: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const r = 212 * Math.pow(0.11, t);
      const theta = baseAngle + t * Math.PI * 2.15;
      const x = CENTER + Math.cos(theta) * r;
      const y = CENTER + Math.sin(theta) * r;
      segments.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    paths.push(segments.join(" "));
  }
  return paths;
}

/** Generate nested recursive golden-ratio rotated squares forming a fractal vortex frame. */
function buildFractalSquares(): readonly { readonly points: string; readonly opacity: number }[] {
  const layers = 7;
  const result: { readonly points: string; readonly opacity: number }[] = [];
  let r = 186;
  let angle = Math.PI / 4;
  for (let i = 0; i < layers; i++) {
    const pts: string[] = [];
    for (let corner = 0; corner < 4; corner++) {
      const a = angle + (corner * Math.PI) / 2;
      pts.push(`${(CENTER + Math.cos(a) * r).toFixed(1)},${(CENTER + Math.sin(a) * r).toFixed(1)}`);
    }
    result.push({ points: pts.join(" "), opacity: 0.12 + (i / layers) * 0.24 });
    r *= 0.815;
    angle += Math.PI / 12;
  }
  return result;
}

/** Generate an {8/3} sacred star polygon (octagram). */
function buildStarPolygon(n: number, step: number, radius: number): string {
  const pts: string[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((i * step) / n) * TAU - Math.PI / 2;
    pts.push(`${(CENTER + Math.cos(a) * radius).toFixed(1)},${(CENTER + Math.sin(a) * radius).toFixed(1)}`);
  }
  return pts.join(" ");
}

/** Generate 6 Flower-of-Life petal circles around the core. */
function buildSeedOfLife(radius: number): readonly { readonly cx: number; readonly cy: number }[] {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * TAU - Math.PI / 2;
    return {
      cx: Number((CENTER + Math.cos(a) * radius).toFixed(1)),
      cy: Number((CENTER + Math.sin(a) * radius).toFixed(1)),
    };
  });
}

/** Generate 72 engraved astrolabe ticks around the outer celestial ring. */
function buildAstrolabeTicks(innerR: number): readonly {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly major: boolean;
}[] {
  return Array.from({ length: 72 }, (_, i) => {
    const a = (i / 72) * TAU - Math.PI / 2;
    const major = i % 6 === 0;
    const outerR = innerR + (major ? 14 : 6);
    return {
      x1: Number((CENTER + Math.cos(a) * innerR).toFixed(1)),
      y1: Number((CENTER + Math.sin(a) * innerR).toFixed(1)),
      x2: Number((CENTER + Math.cos(a) * outerR).toFixed(1)),
      y2: Number((CENTER + Math.sin(a) * outerR).toFixed(1)),
      major,
    };
  });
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

const VORTEX_SPIRALS = buildVortexSpirals();
const FRACTAL_SQUARES = buildFractalSquares();
const OCTAGRAM_POINTS = buildStarPolygon(8, 3, 152);
const SEED_PETALS = buildSeedOfLife(68);
const ASTROLABE_TICKS = buildAstrolabeTicks(218);

const ORBITAL_STARS = [
  { x: 64, y: 74, size: 11, delay: "0s", accent: true },
  { x: 454, y: 88, size: 8, delay: "1.1s", accent: false },
  { x: 472, y: 392, size: 12, delay: "2.3s", accent: true },
  { x: 76, y: 446, size: 7.5, delay: "0.7s", accent: false },
  { x: 260, y: 20, size: 9, delay: "1.6s", accent: true },
  { x: 260, y: 500, size: 7, delay: "2.9s", accent: false },
  { x: 24, y: 260, size: 6.5, delay: "1.9s", accent: false },
  { x: 496, y: 260, size: 8.5, delay: "0.4s", accent: true },
] as const;

const AMBIENT_FIELD_STARS = [
  { x: 4, y: 12, size: 10, kind: "star", delay: "0.2s", parallax: -14, zone: "outer" },
  { x: 52, y: 12, size: 7, kind: "cross", delay: "1.7s", parallax: -12, zone: "stage" },
  { x: 87, y: 14, size: 11, kind: "star", delay: "0.5s", parallax: -16, zone: "stage" },
  { x: 89, y: 84, size: 8.5, kind: "diamond", delay: "2.3s", parallax: 14, zone: "stage" },
  { x: 53, y: 88, size: 7.5, kind: "star", delay: "1.1s", parallax: 12, zone: "stage" },
  { x: 48, y: 46, size: 6.5, kind: "diamond", delay: "0.8s", parallax: 10, zone: "stage" },
] as const;

/**
 * Full-bleed celestial starfield and subtle floating Void-Vision geometric motes
 * framing the hero canvas without obscuring text legibility.
 */
export function HeroStarfield() {
  return (
    <div class="hero-starfield" aria-hidden="true">
      <For each={AMBIENT_FIELD_STARS}>
        {(item) => (
          <span
            class={`hero-mote hero-mote--${item.kind} hero-mote--zone-${item.zone}`}
            data-parallax={String(item.parallax)}
            style={{
              left: `${item.x}%`,
              top: `${item.y}%`,
              width: `${item.size * 2}px`,
              height: `${item.size * 2}px`,
              "animation-delay": item.delay,
            }}
          >
            <svg viewBox="0 0 24 24" width={item.size * 2} height={item.size * 2}>
              {item.kind === "star" && <path d={starPath(12, 12, 10, 2.2)} fill="currentColor" />}
              {item.kind === "diamond" && (
                <>
                  <polygon points="12,2 21,12 12,22 3,12" fill="none" stroke="currentColor" stroke-width="1.35" />
                  <polygon points="12,6.5 16.5,12 12,17.5 7.5,12" fill="none" stroke="currentColor" stroke-width="0.9" opacity="0.6" />
                </>
              )}
              {item.kind === "cross" && (
                <g stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
                  <line x1="12" y1="3" x2="12" y2="21" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
                </g>
              )}
            </svg>
          </span>
        )}
      </For>
    </div>
  );
}

/**
 * Centerpiece interactive SVG Sacred-Geometry Vortex + Live 3D Rotating Wireframe Polyhedron.
 * Combines Void-Vision celestial astrolabe geometry, Vortex logarithmic spiral arms, recursive
 * fractal framing, and a true 3D perspective-projected Merkaba / Icosahedron / Dodecahedron core.
 */
export function LandingHeroGeometry() {
  const [solidIdx, setSolidIdx] = createSignal(0);
  const [frame, setFrame] = createSignal(projectSolid(SOLIDS[0]!, 0.42, 0.58, 0.18));
  let hostEl: HTMLDivElement | undefined;

  onMount(() => {
    if (typeof window === "undefined") return;

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    let reduced = mediaQuery?.matches ?? false;
    let rx = 0.42;
    let ry = 0.58;
    let rz = 0.18;
    let targetTiltX = 0;
    let targetTiltY = 0;
    let tiltX = 0;
    let tiltY = 0;
    let inView = true;
    let rafId = 0;
    let lastTs = performance.now();

    const drawStatic = () => {
      const solid = SOLIDS[solidIdx()]!;
      setFrame(projectSolid(solid, 0.44, 0.62, 0.16));
    };

    const tick = (now: number) => {
      rafId = 0;
      if (reduced || !inView || document.visibilityState === "hidden") return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const scrollFactor = (window.scrollY || 0) * 0.0022;
      rx += dt * 0.24;
      ry += dt * 0.36;
      rz += dt * 0.09;

      tiltX += (targetTiltX - tiltX) * Math.min(1, dt * 4.5);
      tiltY += (targetTiltY - tiltY) * Math.min(1, dt * 4.5);

      const solid = SOLIDS[solidIdx()]!;
      setFrame(projectSolid(solid, rx + tiltY * 0.45 + scrollFactor * 0.6, ry + tiltX * 0.55 + scrollFactor, rz));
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

  function cycleSolid() {
    const next = (solidIdx() + 1) % SOLIDS.length;
    setSolidIdx(next);
    setFrame(projectSolid(SOLIDS[next]!, 0.44, 0.62, 0.16));
  }

  return (
    <div ref={(el) => { hostEl = el; }} class="hero-geometry-stage" data-parallax="12">
      <button
        type="button"
        class="hero-geometry-trigger"
        onClick={cycleSolid}
        aria-label={`Cycle sacred geometry polyhedron (current: ${SOLIDS[solidIdx()]!.label})`}
        title={`Click to morph polyhedron (${SOLIDS[solidIdx()]!.label})`}
      >
        <svg
          class="hero-geometry-svg"
          viewBox="0 0 520 520"
          role="img"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="pelen-void-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.28" />
              <stop offset="38%" stop-color="var(--chart-3, var(--info))" stop-opacity="0.12" />
              <stop offset="72%" stop-color="var(--primary)" stop-opacity="0.03" />
              <stop offset="100%" stop-color="var(--background)" stop-opacity="0" />
            </radialGradient>

            <radialGradient id="pelen-core-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="var(--foreground)" stop-opacity="0.22" />
              <stop offset="55%" stop-color="var(--primary)" stop-opacity="0.08" />
              <stop offset="100%" stop-color="var(--primary)" stop-opacity="0" />
            </radialGradient>

            <linearGradient id="pelen-vortex-stroke" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.88" />
              <stop offset="52%" stop-color="var(--info, var(--primary))" stop-opacity="0.52" />
              <stop offset="100%" stop-color="var(--chart-3, var(--primary))" stop-opacity="0.14" />
            </linearGradient>

            <filter id="pelen-wire-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Soft atmospheric halo */}
          <circle cx={CENTER} cy={CENTER} r="245" fill="url(#pelen-void-glow)" />
          <circle cx={CENTER} cy={CENTER} r="108" fill="url(#pelen-core-halo)" />

          {/* Tilted celestial orbital ellipses */}
          <g class="geo-ellipses" opacity="0.34">
            <ellipse
              cx={CENTER}
              cy={CENTER}
              rx="244"
              ry="96"
              transform={`rotate(-26 ${CENTER} ${CENTER})`}
              fill="none"
              stroke="var(--primary)"
              stroke-width="0.9"
              stroke-dasharray="4 7"
            />
            <ellipse
              cx={CENTER}
              cy={CENTER}
              rx="244"
              ry="96"
              transform={`rotate(26 ${CENTER} ${CENTER})`}
              fill="none"
              stroke="var(--info, var(--primary))"
              stroke-width="0.85"
              stroke-dasharray="2 9"
              opacity="0.72"
            />
          </g>

          {/* Outer engraved celestial astrolabe ring (slow clockwise orbit + scroll rotation) */}
          <g class="geo-orbit-cw">
            <circle
              cx={CENTER}
              cy={CENTER}
              r="236"
              fill="none"
              stroke="var(--border)"
              stroke-width="1"
              stroke-dasharray="2 8"
              opacity="0.7"
            />
            <circle
              cx={CENTER}
              cy={CENTER}
              r="218"
              fill="none"
              stroke="var(--primary)"
              stroke-width="1"
              opacity="0.34"
            />
            <For each={ASTROLABE_TICKS}>
              {(tick) => (
                <line
                  x1={tick.x1}
                  y1={tick.y1}
                  x2={tick.x2}
                  y2={tick.y2}
                  stroke={tick.major ? "var(--primary)" : "var(--muted-foreground)"}
                  stroke-width={tick.major ? "1.35" : "0.85"}
                  opacity={tick.major ? "0.68" : "0.34"}
                />
              )}
            </For>
          </g>

          {/* Logarithmic Vortex spiral arms sweeping inward */}
          <g class="geo-orbit-ccw">
            <For each={VORTEX_SPIRALS}>
              {(d, i) => (
                <>
                  <path
                    d={d}
                    fill="none"
                    stroke="url(#pelen-vortex-stroke)"
                    stroke-width="1.35"
                    stroke-linecap="round"
                    opacity="0.42"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--primary)"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-dasharray="14 48"
                    class="geo-spiral-pulse"
                    style={{ "animation-delay": `${-i() * 1.1}s` }}
                    opacity="0.78"
                  />
                </>
              )}
            </For>
          </g>

          {/* Recursive golden-ratio fractal square vortex */}
          <g class="geo-fractal-spin">
            <For each={FRACTAL_SQUARES}>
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

          {/* Sacred geometry octagram {8/3} & Seed-of-Life petal halo */}
          <g class="geo-sigil-breathe">
            <circle
              cx={CENTER}
              cy={CENTER}
              r="152"
              fill="none"
              stroke="var(--info, var(--primary))"
              stroke-width="1"
              stroke-dasharray="5 7"
              opacity="0.38"
            />
            <polygon
              points={OCTAGRAM_POINTS}
              fill="none"
              stroke="var(--foreground)"
              stroke-width="1"
              opacity="0.22"
            />
            <For each={SEED_PETALS}>
              {(petal) => (
                <circle
                  cx={petal.cx}
                  cy={petal.cy}
                  r="68"
                  fill="none"
                  stroke="var(--primary)"
                  stroke-width="0.85"
                  opacity="0.24"
                />
              )}
            </For>
          </g>

          {/* True 3D perspective-projected wireframe polyhedron (glow pass + crisp line pass + nodes) */}
          <g class="geo-polyhedron">
            <g filter="url(#pelen-wire-glow)" opacity="0.58">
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
                    opacity={(edge.opacity * 0.45).toFixed(2)}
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
                    stroke-width="0.85"
                    opacity={v.opacity.toFixed(2)}
                  />
                )}
              </For>
            </g>
            {/* Central luminous four-point star core */}
            <path
              d={starPath(CENTER, CENTER, 13, 3.1)}
              fill="var(--primary)"
              opacity="0.92"
              class="geo-core-star"
            />
            <circle cx={CENTER} cy={CENTER} r="2.8" fill="var(--background)" />
          </g>

          {/* Twinkling celestial 4-point star beacons */}
          <g>
            <For each={ORBITAL_STARS}>
              {(star) => (
                <path
                  d={starPath(star.x, star.y, star.size, star.size * 0.22)}
                  fill={star.accent ? "var(--primary)" : "var(--foreground)"}
                  class="geo-twinkle-star"
                  style={{ "animation-delay": star.delay }}
                />
              )}
            </For>
          </g>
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
