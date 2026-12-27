import { For, onCleanup, onMount } from "solid-js";

type V3 = readonly [number, number, number];
type Edge = readonly [number, number];

interface SolidGeom {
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

// Celestial Armillary & Dual-Shell Crystal coordinate space
const CORE_SIZE = 320;
const CORE_C = 160;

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

function buildIcosahedron(): SolidGeom {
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
    vertices,
    edges: edgesByMinDistance(vertices),
    scale: 66,
  };
}

function buildOctahedron(): SolidGeom {
  const vertices: V3[] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  return {
    vertices,
    edges: edgesByMinDistance(vertices),
    scale: 34,
  };
}

const OUTER_ICOSAHEDRON = buildIcosahedron();
const INNER_OCTAHEDRON = buildOctahedron();

interface ProjectedVertex {
  x: number;
  y: number;
  r: number;
  opacity: number;
  depth: number;
}

interface ProjectedRing {
  backD: string;
  frontD: string;
  nodeX: number;
  nodeY: number;
  nodeR: number;
  nodeFront: boolean;
}

interface CelestialCoreFrame {
  rings: readonly ProjectedRing[];
  outerBackD: string;
  outerFrontD: string;
  outerVertices: readonly ProjectedVertex[];
  innerD: string;
}

function rotatePoint([x0, y0, z0]: V3, rx: number, ry: number, rz: number): V3 {
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);

  const x1 = x0 * cz - y0 * sz;
  const y1 = x0 * sz + y0 * cz;
  const z1 = z0;

  const y2 = y1 * cx - z1 * sx;
  const z2 = y1 * sx + z1 * cx;

  const x3 = x1 * cy + z2 * sy;
  const z3 = -x1 * sy + z2 * cy;

  return [x3, y2, z3] as const;
}

/**
 * Project a 3D solid into batched back/front SVG path strings so each animation frame updates
 * a tiny fixed set of SVG paths directly on the DOM with zero SolidJS reconciliation overhead.
 */
function projectSolidPaths(
  solid: SolidGeom,
  rx: number,
  ry: number,
  rz: number,
): { backD: string; frontD: string; vertices: ProjectedVertex[] } {
  const focal = 4.2;

  const vertices: ProjectedVertex[] = solid.vertices.map((pt) => {
    const [x3, y2, z3] = rotatePoint(pt, rx, ry, rz);
    const k = focal / (focal + z3);
    const depth = Math.max(0.22, Math.min(1, (k - 0.72) / 0.56));
    return {
      x: CORE_C + x3 * k * solid.scale,
      y: CORE_C + y2 * k * solid.scale,
      r: 1.3 + depth * 1.65,
      opacity: 0.34 + depth * 0.66,
      depth,
    };
  });

  const backParts: string[] = [];
  const frontParts: string[] = [];
  for (const [a, b] of solid.edges) {
    const pa = vertices[a]!;
    const pb = vertices[b]!;
    const seg = `M${pa.x.toFixed(1)},${pa.y.toFixed(1)}L${pb.x.toFixed(1)},${pb.y.toFixed(1)}`;
    if ((pa.depth + pb.depth) * 0.5 >= 0.56) {
      frontParts.push(seg);
    } else {
      backParts.push(seg);
    }
  }

  return {
    backD: backParts.join(""),
    frontD: frontParts.join(""),
    vertices,
  };
}

/**
 * Project a true 3D armillary ring split into back (z > 0) and front (z <= 0) SVG path segments
 * so the rings visually wrap behind and in front of the central floating crystal.
 */
function projectArmillaryRing(
  radius: number,
  ringRx: number,
  ringRy: number,
  ringRz: number,
  worldRx: number,
  worldRy: number,
  worldRz: number,
  nodePhase: number,
): ProjectedRing {
  const segments = 48;
  const focal = 4.2;
  const scale = 104;
  const backSegs: string[] = [];
  const frontSegs: string[] = [];

  const projectAt = (theta: number) => {
    const local: V3 = [Math.cos(theta) * radius, Math.sin(theta) * radius, 0];
    const tilted = rotatePoint(local, ringRx, ringRy, ringRz);
    const [x3, y2, z3] = rotatePoint(tilted, worldRx, worldRy, worldRz);
    const k = focal / (focal + z3);
    return {
      x: CORE_C + x3 * k * scale,
      y: CORE_C + y2 * k * scale,
      z: z3,
      k,
    };
  };

  let prev = projectAt(0);
  let prevFront = prev.z <= 0;
  let openFront = false;
  let openBack = false;

  for (let i = 1; i <= segments; i++) {
    const curr = projectAt((i / segments) * TAU);
    const currFront = curr.z <= 0;
    const isFront = prevFront && currFront;
    if (isFront) {
      if (!openFront) {
        frontSegs.push(`M${prev.x.toFixed(1)},${prev.y.toFixed(1)}`);
        openFront = true;
        openBack = false;
      }
      frontSegs.push(`L${curr.x.toFixed(1)},${curr.y.toFixed(1)}`);
    } else {
      if (!openBack) {
        backSegs.push(`M${prev.x.toFixed(1)},${prev.y.toFixed(1)}`);
        openBack = true;
        openFront = false;
      }
      backSegs.push(`L${curr.x.toFixed(1)},${curr.y.toFixed(1)}`);
    }
    prev = curr;
    prevFront = currFront;
  }

  const sat = projectAt(nodePhase);
  return {
    backD: backSegs.join(""),
    frontD: frontSegs.join(""),
    nodeX: sat.x,
    nodeY: sat.y,
    nodeR: Number((1.7 + sat.k * 1.35).toFixed(2)),
    nodeFront: sat.z <= 0,
  };
}

function projectCelestialCore(
  rx: number,
  ry: number,
  rz: number,
  t: number,
): CelestialCoreFrame {
  const outer = projectSolidPaths(OUTER_ICOSAHEDRON, rx, ry, rz);
  const inner = projectSolidPaths(INNER_OCTAHEDRON, -rx * 1.35 + 0.35, -ry * 1.2 - 0.4, rz * 1.4);

  const rings: ProjectedRing[] = [
    projectArmillaryRing(1.24, 1.18, 0.24, t * 0.12, rx * 0.42, ry * 0.42, rz * 0.35, t * 0.45),
    projectArmillaryRing(1.08, 0.42, 1.14, -t * 0.16, rx * 0.42, ry * 0.42, rz * 0.35, t * 0.62 + 2.1),
    projectArmillaryRing(0.92, -0.82, 0.78, t * 0.1, rx * 0.42, ry * 0.42, rz * 0.35, -t * 0.5 + 4.2),
  ];

  return {
    rings,
    outerBackD: outer.backD,
    outerFrontD: outer.frontD,
    outerVertices: outer.vertices,
    innerD: inner.backD + inner.frontD,
  };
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

/** Generate 96 engraved outer astrolabe ticks batched into 2 SVG path strings (minor & major). */
function buildOuterAstrolabeTickPaths(innerR: number): { readonly majorD: string; readonly minorD: string } {
  const majorParts: string[] = [];
  const minorParts: string[] = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * TAU - Math.PI / 2;
    const major = i % 8 === 0;
    const outerR = innerR + (major ? 18 : 7);
    const seg = `M${(PORTAL_CX + Math.cos(a) * innerR).toFixed(1)},${(PORTAL_CY + Math.sin(a) * innerR).toFixed(1)}L${(PORTAL_CX + Math.cos(a) * outerR).toFixed(1)},${(PORTAL_CY + Math.sin(a) * outerR).toFixed(1)}`;
    if (major) majorParts.push(seg);
    else minorParts.push(seg);
  }
  return { majorD: majorParts.join(""), minorD: minorParts.join("") };
}

const PORTAL_SPIRALS_PATH = buildPortalSpirals().join(" ");
const PORTAL_FRACTALS = buildPortalFractalTunnel();
const OUTER_TICK_PATHS = buildOuterAstrolabeTickPaths(472);

// Subtle outer-margin prism accents flanking the wide astrolabe
const PORTAL_STARS = [
  { x: 112, y: 580, size: 8, delay: "2.4s", accent: false },
  { x: 214, y: 742, size: 10, delay: "0.9s", accent: true },
  { x: 1326, y: 588, size: 8.5, delay: "1.3s", accent: false },
  { x: 1222, y: 746, size: 10, delay: "2.8s", accent: true },
] as const;

const PORTAL_DIAMONDS = [
  { x: 148, y: 510, r: 10, delay: "0.6s" },
  { x: 1292, y: 514, r: 10, delay: "1.8s" },
  { x: 294, y: 690, r: 8, delay: "2.5s" },
  { x: 1146, y: 690, r: 8, delay: "1.2s" },
] as const;

interface ConstellationStar {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly mag: 1 | 2 | 3;
}

interface LocalStar {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly mag: 1 | 2 | 3;
}

interface ConstellationLetter {
  readonly char: string;
  readonly cx: number;
  readonly cy: number;
  readonly delaySec: number;
  readonly driftVariant: "a" | "b";
  readonly driftDurationSec: number;
  readonly driftDelaySec: number;
  readonly stars: readonly ConstellationStar[];
  readonly edges: readonly (readonly [string, string])[];
}

interface SkyFieldStar {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly opacity: number;
  readonly tone: "fg" | "primary" | "info";
  readonly sparkle: boolean;
}

/**
 * Rotate an organic local star asterism by its astronomical tilt around (0, 0) while recording
 * its celestial center (cx, cy) so each constellation can drift and subtly rotate around its
 * own center in SVG space.
 */
function placeAsterism(
  char: string,
  delaySec: number,
  cx: number,
  cy: number,
  tiltDeg: number,
  scale: number,
  driftVariant: "a" | "b",
  driftDurationSec: number,
  driftDelaySec: number,
  localStars: readonly LocalStar[],
  edges: readonly (readonly [string, string])[],
): ConstellationLetter {
  const rad = (tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const stars: ConstellationStar[] = localStars.map((s) => {
    const sx = s.x * scale;
    const sy = s.y * scale;
    return {
      id: s.id,
      x: Number((sx * cos - sy * sin).toFixed(1)),
      y: Number((sx * sin + sy * cos).toFixed(1)),
      mag: s.mag,
    };
  });
  return {
    char,
    cx,
    cy,
    delaySec,
    driftVariant,
    driftDurationSec,
    driftDelaySec,
    stars,
    edges,
  };
}

// Organic night-sky star signs spelling P - E - L - E - N along a sweeping celestial half-circle
// dome above the hero headline. Each letter carries its own astronomical tilt, non-uniform star
// spacing (including two structurally distinct E asterisms), and gentle independent drift/rotation.
const PELEN_CONSTELLATION: readonly ConstellationLetter[] = [
  placeAsterism(
    "P",
    0,
    172,
    352,
    -22,
    1.02,
    "a",
    12.4,
    -1.2,
    [
      { id: "p0", x: -42, y: 74, mag: 2 },
      { id: "p1", x: -33, y: 4, mag: 2 },
      { id: "p2", x: -44, y: -72, mag: 1 },
      { id: "p3", x: 14, y: -78, mag: 3 },
      { id: "p4", x: 52, y: -42, mag: 1 },
      { id: "p5", x: 42, y: -1, mag: 2 },
      { id: "p6", x: 8, y: 12, mag: 3 },
    ],
    [
      ["p0", "p1"],
      ["p1", "p2"],
      ["p2", "p3"],
      ["p3", "p4"],
      ["p4", "p5"],
      ["p5", "p6"],
      ["p6", "p1"],
    ],
  ),
  placeAsterism(
    "E",
    0.85,
    416,
    216,
    -13,
    0.95,
    "b",
    14.2,
    -4.6,
    [
      { id: "e1_0", x: -37, y: -72, mag: 1 },
      { id: "e1_1", x: -46, y: 2, mag: 2 },
      { id: "e1_2", x: -34, y: 72, mag: 2 },
      { id: "e1_3", x: 5, y: -76, mag: 3 },
      { id: "e1_4", x: 47, y: -64, mag: 2 },
      { id: "e1_5", x: -4, y: -4, mag: 3 },
      { id: "e1_6", x: 30, y: 6, mag: 1 },
      { id: "e1_7", x: 10, y: 76, mag: 3 },
      { id: "e1_8", x: 52, y: 62, mag: 2 },
    ],
    [
      ["e1_0", "e1_1"],
      ["e1_1", "e1_2"],
      ["e1_0", "e1_3"],
      ["e1_3", "e1_4"],
      ["e1_1", "e1_5"],
      ["e1_5", "e1_6"],
      ["e1_2", "e1_7"],
      ["e1_7", "e1_8"],
    ],
  ),
  placeAsterism(
    "L",
    1.7,
    720,
    148,
    7,
    0.84,
    "a",
    11.6,
    -7.1,
    [
      { id: "l0", x: -38, y: -64, mag: 1 },
      { id: "l1", x: -46, y: 2, mag: 3 },
      { id: "l2", x: -31, y: 62, mag: 1 },
      { id: "l3", x: 13, y: 68, mag: 3 },
      { id: "l4", x: 53, y: 53, mag: 2 },
    ],
    [
      ["l0", "l1"],
      ["l1", "l2"],
      ["l2", "l3"],
      ["l3", "l4"],
    ],
  ),
  placeAsterism(
    "E",
    2.55,
    1024,
    216,
    16,
    0.95,
    "b",
    13.6,
    -2.9,
    [
      { id: "e2_0", x: -44, y: -68, mag: 2 },
      { id: "e2_1", x: -35, y: -3, mag: 1 },
      { id: "e2_2", x: -46, y: 70, mag: 2 },
      { id: "e2_3", x: 0, y: -64, mag: 3 },
      { id: "e2_4", x: 48, y: -74, mag: 1 },
      { id: "e2_5", x: 4, y: 4, mag: 3 },
      { id: "e2_6", x: 34, y: -5, mag: 2 },
      { id: "e2_7", x: 4, y: 66, mag: 3 },
      { id: "e2_8", x: 48, y: 75, mag: 2 },
    ],
    [
      ["e2_0", "e2_1"],
      ["e2_1", "e2_2"],
      ["e2_0", "e2_3"],
      ["e2_3", "e2_4"],
      ["e2_1", "e2_5"],
      ["e2_5", "e2_6"],
      ["e2_2", "e2_7"],
      ["e2_7", "e2_8"],
    ],
  ),
  placeAsterism(
    "N",
    3.4,
    1268,
    352,
    22,
    1.02,
    "a",
    15.0,
    -9.4,
    [
      { id: "n0", x: -48, y: 74, mag: 2 },
      { id: "n1", x: -39, y: 2, mag: 3 },
      { id: "n2", x: -50, y: -72, mag: 1 },
      { id: "n3", x: -1, y: -6, mag: 2 },
      { id: "n4", x: 44, y: 72, mag: 1 },
      { id: "n5", x: 53, y: -4, mag: 3 },
      { id: "n6", x: 42, y: -74, mag: 2 },
    ],
    [
      ["n0", "n1"],
      ["n1", "n2"],
      ["n2", "n3"],
      ["n3", "n4"],
      ["n4", "n5"],
      ["n5", "n6"],
    ],
  ),
];

const CONSTELLATION_STAR_LOOKUP: ReadonlyMap<string, ConstellationStar> = new Map(
  PELEN_CONSTELLATION.flatMap((letter) => letter.stars.map((s) => [s.id, s] as const)),
);

/** Deterministic deep-sky background starfield scattered organically along the celestial dome band. */
function buildNightSkyField(): readonly SkyFieldStar[] {
  let seed = 0x50454c45;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const stars: SkyFieldStar[] = [];
  const tones: readonly ("fg" | "primary" | "info")[] = ["fg", "fg", "fg", "primary", "info"];
  for (let i = 0; i < 88; i++) {
    const alongBand = i < 58;
    let x: number;
    let y: number;
    if (alongBand) {
      // Cluster loosely along the sweeping dome arc so the sky feels like a Milky Way band
      const t = next();
      x = 34 + t * 1372;
      const dx = (x - 720) / 680;
      const archY = 146 + dx * dx * 265;
      const spread = (next() - 0.5) * 205 + (next() - 0.5) * 85;
      y = Math.max(24, Math.min(540, archY + spread));
    } else {
      x = 24 + next() * 1392;
      y = 24 + next() * 516;
    }
    const rRoll = next();
    const r = rRoll > 0.9 ? 1.85 : rRoll > 0.58 ? 1.25 : 0.8;
    const sparkle = rRoll > 0.92;
    stars.push({
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
      r,
      opacity: Number((0.28 + next() * 0.52).toFixed(2)),
      tone: tones[Math.floor(next() * tones.length)]!,
      sparkle,
    });
  }
  return stars;
}

const NIGHT_SKY_FIELD = buildNightSkyField();

/**
 * Full-width organic night-sky star sign arching in a celestial half-circle dome above the hero
 * sentence, spelling P-E-L-E-N with angled constellations, a deep-sky starfield, and rolling
 * pulsation. The starfield + ecliptic dome rasterize once as a single static SVG layer, while
 * each of the five constellation glyphs is its own compact GPU-composited SVG layer drifting,
 * rotating, and pulsing smoothly on the compositor thread.
 */
export function HeroConstellationPelen() {
  return (
    <div class="hero-constellation" aria-hidden="true">
      <div class="hero-constellation-stage">
        {/* Static deep-sky starfield + celestial ecliptic dome arc (rasterized once) */}
        <svg
          class="hero-constellation-layer"
          viewBox="0 0 1440 560"
          preserveAspectRatio="xMidYMid meet"
        >
          <path
            d="M 44 445 Q 720 -148 1396 445"
            fill="none"
            stroke="var(--primary)"
            stroke-width="0.9"
            stroke-dasharray="2 12"
            opacity="0.2"
          />
          <For each={NIGHT_SKY_FIELD}>
            {(s) => {
              const fill =
                s.tone === "primary"
                  ? "var(--primary)"
                  : s.tone === "info"
                    ? "var(--info, var(--primary))"
                    : "var(--foreground)";
              return s.sparkle ? (
                <path
                  d={starPath(s.x, s.y, s.r * 3.1, s.r * 0.65)}
                  fill={fill}
                  opacity={s.opacity}
                />
              ) : (
                <circle cx={s.x} cy={s.y} r={s.r} fill={fill} opacity={s.opacity} />
              );
            }}
          </For>
        </svg>

        {/* Five individually composited constellation glyphs drifting, rotating, and pulsing on GPU */}
        <For each={PELEN_CONSTELLATION}>
          {(letter, idx) => {
            const haloId = `pelen-star-halo-${idx()}`;
            return (
              <div
                class="constellation-anchor"
                style={{
                  left: `${((letter.cx / 1440) * 100).toFixed(3)}%`,
                  top: `${((letter.cy / 560) * 100).toFixed(3)}%`,
                }}
              >
                <svg
                  class={`constellation-glyph constellation-glyph--${letter.driftVariant}`}
                  viewBox="-115 -115 230 230"
                  style={{
                    "--drift-dur": `${letter.driftDurationSec}s`,
                    "--drift-delay": `${letter.driftDelaySec}s`,
                    "--wave-delay": `${letter.delaySec}s`,
                  }}
                >
                  <defs>
                    <radialGradient id={haloId} cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.78" />
                      <stop offset="46%" stop-color="var(--primary)" stop-opacity="0.22" />
                      <stop offset="100%" stop-color="var(--primary)" stop-opacity="0" />
                    </radialGradient>
                  </defs>

                  <For each={letter.edges}>
                    {([fromId, toId]) => {
                      const a = CONSTELLATION_STAR_LOOKUP.get(fromId)!;
                      const b = CONSTELLATION_STAR_LOOKUP.get(toId)!;
                      return (
                        <>
                          <line
                            x1={a.x}
                            y1={a.y}
                            x2={b.x}
                            y2={b.y}
                            stroke="var(--primary)"
                            stroke-width="5.2"
                            stroke-linecap="round"
                            opacity="0.12"
                          />
                          <line
                            x1={a.x}
                            y1={a.y}
                            x2={b.x}
                            y2={b.y}
                            stroke="var(--primary)"
                            stroke-width="2.4"
                            stroke-linecap="round"
                            opacity="0.28"
                          />
                          <line
                            x1={a.x}
                            y1={a.y}
                            x2={b.x}
                            y2={b.y}
                            stroke="var(--foreground)"
                            stroke-width="1.3"
                            stroke-linecap="round"
                            opacity="0.72"
                          />
                        </>
                      );
                    }}
                  </For>

                  <For each={letter.stars}>
                    {(star) => (
                      <>
                        {star.mag === 1 && (
                          <>
                            <circle cx={star.x} cy={star.y} r="24" fill={`url(#${haloId})`} />
                            <circle
                              cx={star.x}
                              cy={star.y}
                              r="10.5"
                              fill="none"
                              stroke="var(--primary)"
                              stroke-width="0.9"
                              opacity="0.52"
                            />
                            <path
                              d={starPath(star.x, star.y, 12.2, 2.55)}
                              fill="var(--foreground)"
                            />
                            <circle cx={star.x} cy={star.y} r="3.1" fill="var(--primary)" />
                          </>
                        )}
                        {star.mag === 2 && (
                          <>
                            <circle
                              cx={star.x}
                              cy={star.y}
                              r="13"
                              fill={`url(#${haloId})`}
                              opacity="0.72"
                            />
                            <path
                              d={starPath(star.x, star.y, 7.6, 1.7)}
                              fill="var(--primary)"
                            />
                            <circle cx={star.x} cy={star.y} r="2.5" fill="var(--foreground)" />
                          </>
                        )}
                        {star.mag === 3 && (
                          <>
                            <circle
                              cx={star.x}
                              cy={star.y}
                              r="6"
                              fill={`url(#${haloId})`}
                              opacity="0.55"
                            />
                            <circle cx={star.x} cy={star.y} r="2.45" fill="var(--primary)" />
                            <circle cx={star.x} cy={star.y} r="1.25" fill="var(--foreground)" />
                          </>
                        )}
                      </>
                    )}
                  </For>
                </svg>
              </div>
            );
          }}
        </For>
      </div>
    </div>
  );
}

/**
 * Monumental full-viewport Sacred-Geometry Vortex Portal spanning the entire single-column hero.
 * Rendered as a single static high-resolution SVG layer (rasterized once on load with zero
 * rotating full-viewport overdraw) while gliding smoothly via GPU translate3d scroll parallax.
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

        <g stroke="var(--border)" stroke-width="0.9" opacity="0.48">
          <line x1={PORTAL_CX} y1="0" x2={PORTAL_CX} y2={PORTAL_H} stroke-dasharray="3 9" />
          <line x1="0" y1={PORTAL_CY} x2={PORTAL_W} y2={PORTAL_CY} stroke-dasharray="3 9" />
        </g>

        {/* Outer celestial astrolabe rings & 96 engraved ticks */}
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
        <path d={OUTER_TICK_PATHS.minorD} fill="none" stroke="var(--muted-foreground)" stroke-width="0.85" opacity="0.26" />
        <path d={OUTER_TICK_PATHS.majorD} fill="none" stroke="var(--primary)" stroke-width="1.45" opacity="0.6" />

        {/* Tilted orbital ellipses */}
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

        {/* 6 sweeping logarithmic Vortex spiral arms & recursive fractal tunnel */}
        <path
          d={PORTAL_SPIRALS_PATH}
          fill="none"
          stroke="url(#pelen-portal-spiral)"
          stroke-width="1.3"
          stroke-linecap="round"
          opacity="0.46"
        />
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

        <g opacity="0.72">
          <For each={PORTAL_STARS}>
            {(star) => (
              <path
                d={starPath(star.x, star.y, star.size, star.size * 0.22)}
                fill={star.accent ? "var(--primary)" : "var(--foreground)"}
              />
            )}
          </For>
          <For each={PORTAL_DIAMONDS}>
            {(dia) => (
              <g>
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

const ARMILLARY_STYLES: readonly { readonly stroke: string; readonly dashed: boolean }[] = [
  { stroke: "var(--primary)", dashed: false },
  { stroke: "var(--info, var(--primary))", dashed: true },
  { stroke: "var(--foreground)", dashed: false },
];

/**
 * Autonomous, living 3D Celestial Armillary Gyroscope nestled beneath the P-E-L-E-N star arch.
 * True perspective-projected tilted armillary rings wrap behind and in front of a dual-shell
 * crystal (outer icosahedron + counter-rotating inner octahedron diamond) around a pulsar core.
 * Mutates pre-allocated SVG refs directly inside rAF (zero SolidJS per-frame reconciliation and
 * zero SVG blur filters) for locked high-refresh-rate smoothness.
 */
export function HeroCelestialCore() {
  const initial = projectCelestialCore(0.42, 0.58, 0.14, 0.8);
  let hostEl: HTMLDivElement | undefined;
  const ringBackRefs: (SVGPathElement | undefined)[] = [];
  const ringFrontRefs: (SVGPathElement | undefined)[] = [];
  const satBackRefs: (SVGCircleElement | undefined)[] = [];
  const satFrontRefs: (SVGCircleElement | undefined)[] = [];
  const satHaloRefs: (SVGCircleElement | undefined)[] = [];
  const vertexRefs: (SVGCircleElement | undefined)[] = [];
  let innerGlowRef: SVGPathElement | undefined;
  let innerCoreRef: SVGPathElement | undefined;
  let outerGlowRef: SVGPathElement | undefined;
  let outerBackRef: SVGPathElement | undefined;
  let outerFrontRef: SVGPathElement | undefined;

  const paintFrame = (f: CelestialCoreFrame) => {
    for (let i = 0; i < f.rings.length; i++) {
      const ring = f.rings[i]!;
      ringBackRefs[i]?.setAttribute("d", ring.backD);
      ringFrontRefs[i]?.setAttribute("d", ring.frontD);

      const cx = ring.nodeX.toFixed(1);
      const cy = ring.nodeY.toFixed(1);
      const r = String(ring.nodeR);

      const backDot = satBackRefs[i];
      if (backDot) {
        backDot.setAttribute("cx", cx);
        backDot.setAttribute("cy", cy);
        backDot.setAttribute("r", r);
        backDot.setAttribute("opacity", ring.nodeFront ? "0" : "0.38");
      }
      const frontDot = satFrontRefs[i];
      if (frontDot) {
        frontDot.setAttribute("cx", cx);
        frontDot.setAttribute("cy", cy);
        frontDot.setAttribute("r", r);
        frontDot.setAttribute("opacity", ring.nodeFront ? "1" : "0");
      }
      const halo = satHaloRefs[i];
      if (halo) {
        halo.setAttribute("cx", cx);
        halo.setAttribute("cy", cy);
        halo.setAttribute("r", (ring.nodeR * 2.2).toFixed(2));
        halo.setAttribute("opacity", ring.nodeFront ? "0.24" : "0");
      }
    }

    innerGlowRef?.setAttribute("d", f.innerD);
    innerCoreRef?.setAttribute("d", f.innerD);
    outerGlowRef?.setAttribute("d", f.outerFrontD);
    outerBackRef?.setAttribute("d", f.outerBackD);
    outerFrontRef?.setAttribute("d", f.outerFrontD);

    for (let i = 0; i < f.outerVertices.length; i++) {
      const v = f.outerVertices[i]!;
      const dot = vertexRefs[i];
      if (dot) {
        dot.setAttribute("cx", v.x.toFixed(1));
        dot.setAttribute("cy", v.y.toFixed(1));
        dot.setAttribute("r", v.r.toFixed(2));
        dot.setAttribute("opacity", v.opacity.toFixed(2));
      }
    }
  };

  onMount(() => {
    if (typeof window === "undefined") return;

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    let reduced = mediaQuery?.matches ?? false;
    let rx = 0.42;
    let ry = 0.58;
    let rz = 0.14;
    let t = 0.8;
    let targetTiltX = 0;
    let targetTiltY = 0;
    let tiltX = 0;
    let tiltY = 0;
    let inView = true;
    let rafId = 0;
    let lastTs = performance.now();

    const drawStatic = () => {
      paintFrame(projectCelestialCore(0.42, 0.58, 0.14, 0.8));
    };

    const tick = (now: number) => {
      rafId = 0;
      if (reduced || !inView || document.visibilityState === "hidden") return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const scrollFactor = (window.scrollY || 0) * 0.0022;
      rx += dt * 0.22;
      ry += dt * 0.34;
      rz += dt * 0.08;
      t += dt;

      tiltX += (targetTiltX - tiltX) * Math.min(1, dt * 4.2);
      tiltY += (targetTiltY - tiltY) * Math.min(1, dt * 4.2);

      paintFrame(
        projectCelestialCore(
          rx + tiltY * 0.52 + scrollFactor * 0.55,
          ry + tiltX * 0.62 + scrollFactor,
          rz,
          t,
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
      if (reduced || !inView) return;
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
    if (typeof mediaQuery?.addEventListener === "function") {
      mediaQuery.addEventListener("change", onMotionPref);
    }

    if (reduced) drawStatic();
    else startLoop();

    onCleanup(() => {
      stopLoop();
      io?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      if (typeof mediaQuery?.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onMotionPref);
      }
    });
  });

  return (
    <div ref={(el) => { hostEl = el; }} class="hero-celestial-core" aria-hidden="true">
      <svg
        class="hero-celestial-svg"
        viewBox={`0 0 ${CORE_SIZE} ${CORE_SIZE}`}
      >
        <defs>
          <radialGradient id="pelen-core-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.34" />
            <stop offset="46%" stop-color="var(--chart-3, var(--info))" stop-opacity="0.1" />
            <stop offset="100%" stop-color="var(--primary)" stop-opacity="0" />
          </radialGradient>
        </defs>

        <circle cx={CORE_C} cy={CORE_C} r="138" fill="url(#pelen-core-halo)" />

        {/* Back hemispheres of the 3 tilted 3D armillary rings */}
        <g class="geo-armillary-back">
          <For each={ARMILLARY_STYLES}>
            {(style, idx) => {
              const r0 = initial.rings[idx()]!;
              return (
                <>
                  <path
                    ref={(el) => { ringBackRefs[idx()] = el; }}
                    d={r0.backD}
                    fill="none"
                    stroke={style.stroke}
                    stroke-width="0.95"
                    stroke-dasharray={style.dashed ? "3 6" : undefined}
                    opacity="0.22"
                  />
                  <circle
                    ref={(el) => { satBackRefs[idx()] = el; }}
                    cx={r0.nodeX.toFixed(1)}
                    cy={r0.nodeY.toFixed(1)}
                    r={r0.nodeR}
                    fill={style.stroke}
                    opacity={r0.nodeFront ? "0" : "0.38"}
                  />
                </>
              );
            }}
          </For>
        </g>

        {/* Dual-shell 3D crystal: outer icosahedron + counter-rotating inner octahedron */}
        <g class="geo-polyhedron">
          <path
            ref={(el) => { innerGlowRef = el; }}
            d={initial.innerD}
            fill="none"
            stroke="var(--primary)"
            stroke-width="3.2"
            stroke-linecap="round"
            opacity="0.24"
          />
          <path
            ref={(el) => { innerCoreRef = el; }}
            d={initial.innerD}
            fill="none"
            stroke="var(--primary)"
            stroke-width="1.2"
            stroke-linecap="round"
            opacity="0.86"
          />
          <path
            ref={(el) => { outerBackRef = el; }}
            d={initial.outerBackD}
            fill="none"
            stroke="var(--foreground)"
            stroke-width="0.9"
            stroke-linecap="round"
            opacity="0.28"
          />
          <path
            ref={(el) => { outerGlowRef = el; }}
            d={initial.outerFrontD}
            fill="none"
            stroke="var(--primary)"
            stroke-width="3.1"
            stroke-linecap="round"
            opacity="0.18"
          />
          <path
            ref={(el) => { outerFrontRef = el; }}
            d={initial.outerFrontD}
            fill="none"
            stroke="var(--foreground)"
            stroke-width="1.35"
            stroke-linecap="round"
            opacity="0.82"
          />
          <For each={initial.outerVertices}>
            {(v, idx) => (
              <circle
                ref={(el) => { vertexRefs[idx()] = el; }}
                cx={v.x.toFixed(1)}
                cy={v.y.toFixed(1)}
                r={v.r.toFixed(2)}
                fill="var(--primary)"
                stroke="var(--foreground)"
                stroke-width="0.7"
                opacity={v.opacity.toFixed(2)}
              />
            )}
          </For>
          <path
            d={starPath(CORE_C, CORE_C, 10.5, 2.3)}
            fill="var(--foreground)"
            class="geo-core-star"
          />
          <circle cx={CORE_C} cy={CORE_C} r="2.2" fill="var(--primary)" />
        </g>

        {/* Front hemispheres of the 3 tilted 3D armillary rings */}
        <g class="geo-armillary-front">
          <For each={ARMILLARY_STYLES}>
            {(style, idx) => {
              const r0 = initial.rings[idx()]!;
              return (
                <>
                  <path
                    ref={(el) => { ringFrontRefs[idx()] = el; }}
                    d={r0.frontD}
                    fill="none"
                    stroke={style.stroke}
                    stroke-width="1.25"
                    stroke-dasharray={style.dashed ? "3 6" : undefined}
                    opacity="0.74"
                  />
                  <circle
                    ref={(el) => { satHaloRefs[idx()] = el; }}
                    cx={r0.nodeX.toFixed(1)}
                    cy={r0.nodeY.toFixed(1)}
                    r={(r0.nodeR * 2.2).toFixed(2)}
                    fill="var(--primary)"
                    opacity={r0.nodeFront ? "0.24" : "0"}
                  />
                  <circle
                    ref={(el) => { satFrontRefs[idx()] = el; }}
                    cx={r0.nodeX.toFixed(1)}
                    cy={r0.nodeY.toFixed(1)}
                    r={r0.nodeR}
                    fill="var(--foreground)"
                    stroke={style.stroke}
                    stroke-width="0.9"
                    opacity={r0.nodeFront ? "1" : "0"}
                  />
                </>
              );
            }}
          </For>
        </g>
      </svg>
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
