import { createSignal, For, onCleanup, onMount } from "solid-js";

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

interface ProjectedRing {
  readonly backD: string;
  readonly frontD: string;
  readonly node: { readonly x: number; readonly y: number; readonly r: number; readonly front: boolean };
  readonly tone: "primary" | "info" | "fg";
  readonly dashed: boolean;
}

interface CelestialCoreFrame {
  readonly rings: readonly ProjectedRing[];
  readonly outerEdges: readonly ProjectedEdge[];
  readonly outerVertices: readonly ProjectedVertex[];
  readonly innerEdges: readonly ProjectedEdge[];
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

function projectSolid(
  solid: SolidGeom,
  rx: number,
  ry: number,
  rz: number,
  strokeScale = 1,
): { edges: ProjectedEdge[]; vertices: ProjectedVertex[] } {
  const focal = 4.2;

  const projected = solid.vertices.map((pt) => {
    const [x3, y2, z3] = rotatePoint(pt, rx, ry, rz);
    const k = focal / (focal + z3);
    const depth = Math.max(0.22, Math.min(1, (k - 0.72) / 0.56));
    return {
      x: CORE_C + x3 * k * solid.scale,
      y: CORE_C + y2 * k * solid.scale,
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
      opacity: 0.22 + depth * 0.72,
      strokeWidth: (0.72 + depth * 0.85) * strokeScale,
    };
  });

  const vertices: ProjectedVertex[] = projected.map((p) => ({
    x: p.x,
    y: p.y,
    r: 1.3 + p.depth * 1.65,
    opacity: 0.34 + p.depth * 0.66,
  }));

  return { edges, vertices };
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
  tone: "primary" | "info" | "fg",
  dashed: boolean,
): ProjectedRing {
  const segments = 56;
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
    backD: backSegs.join(" "),
    frontD: frontSegs.join(" "),
    node: {
      x: sat.x,
      y: sat.y,
      r: Number((1.7 + sat.k * 1.4).toFixed(2)),
      front: sat.z <= 0,
    },
    tone,
    dashed,
  };
}

function projectCelestialCore(
  rx: number,
  ry: number,
  rz: number,
  t: number,
): CelestialCoreFrame {
  const outer = projectSolid(OUTER_ICOSAHEDRON, rx, ry, rz, 1);
  const inner = projectSolid(INNER_OCTAHEDRON, -rx * 1.35 + 0.35, -ry * 1.2 - 0.4, rz * 1.4, 0.92);

  const rings: ProjectedRing[] = [
    projectArmillaryRing(1.24, 1.18, 0.24, t * 0.12, rx * 0.42, ry * 0.42, rz * 0.35, t * 0.45, "primary", false),
    projectArmillaryRing(1.08, 0.42, 1.14, -t * 0.16, rx * 0.42, ry * 0.42, rz * 0.35, t * 0.62 + 2.1, "info", true),
    projectArmillaryRing(0.92, -0.82, 0.78, t * 0.1, rx * 0.42, ry * 0.42, rz * 0.35, -t * 0.5 + 4.2, "fg", false),
  ];

  return {
    rings,
    outerEdges: outer.edges,
    outerVertices: outer.vertices,
    innerEdges: inner.edges,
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

const PORTAL_SPIRALS = buildPortalSpirals();
const PORTAL_FRACTALS = buildPortalFractalTunnel();
const OUTER_TICKS = buildOuterAstrolabeTicks(472);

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
  readonly delaySec: number;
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
  readonly delaySec: number;
  readonly durationSec: number;
}

/** Rotate and place an organic local star asterism onto the celestial dome arch. */
function placeAsterism(
  char: string,
  delaySec: number,
  cx: number,
  cy: number,
  tiltDeg: number,
  scale: number,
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
      x: Number((cx + sx * cos - sy * sin).toFixed(1)),
      y: Number((cy + sx * sin + sy * cos).toFixed(1)),
      mag: s.mag,
    };
  });
  return { char, delaySec, stars, edges };
}

// Organic night-sky star signs spelling P - E - L - E - N along a sweeping celestial half-circle
// dome above the hero headline. Each letter carries its own astronomical tilt and non-uniform
// star spacing (including two structurally distinct E asterisms) so it reads like real stars.
const PELEN_CONSTELLATION: readonly ConstellationLetter[] = [
  placeAsterism(
    "P",
    0,
    176,
    356,
    -23,
    1.03,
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
    418,
    202,
    -13,
    0.96,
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
    102,
    7,
    0.84,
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
    1022,
    202,
    16,
    0.96,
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
    1264,
    356,
    23,
    1.03,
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

/** Curved celestial bridge arcs linking adjacent asterisms smoothly along the dome. */
function buildBridgeArcs(): readonly string[] {
  const pairs: readonly (readonly [string, string, number])[] = [
    ["p4", "e1_1", -34],
    ["e1_4", "l1", -32],
    ["l4", "e2_0", -30],
    ["e2_6", "n2", -34],
  ];
  return pairs.map(([fromId, toId, lift]) => {
    const a = CONSTELLATION_STAR_LOOKUP.get(fromId)!;
    const b = CONSTELLATION_STAR_LOOKUP.get(toId)!;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5 + lift;
    return `M${a.x},${a.y} Q${mx.toFixed(1)},${my.toFixed(1)} ${b.x},${b.y}`;
  });
}

/** Deterministic deep-sky background starfield concentrated softly along the celestial dome band. */
function buildNightSkyField(): readonly SkyFieldStar[] {
  let seed = 0x50454c45;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const stars: SkyFieldStar[] = [];
  const tones: readonly ("fg" | "primary" | "info")[] = ["fg", "fg", "fg", "primary", "info"];
  for (let i = 0; i < 96; i++) {
    const alongBand = i < 64;
    let x: number;
    let y: number;
    if (alongBand) {
      // Cluster loosely along the sweeping dome arc so the sky feels like a Milky Way band
      const t = next();
      x = 34 + t * 1372;
      const dx = (x - 720) / 680;
      const archY = 98 + dx * dx * 320;
      const spread = (next() - 0.5) * 210 + (next() - 0.5) * 90;
      y = Math.max(18, Math.min(535, archY + spread));
    } else {
      x = 24 + next() * 1392;
      y = 18 + next() * 518;
    }
    const rRoll = next();
    const r = rRoll > 0.9 ? 1.85 : rRoll > 0.58 ? 1.25 : 0.8;
    const sparkle = rRoll > 0.92;
    stars.push({
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
      r,
      opacity: Number((0.18 + next() * 0.56).toFixed(2)),
      tone: tones[Math.floor(next() * tones.length)]!,
      sparkle,
      delaySec: Number((next() * 6.4).toFixed(2)),
      durationSec: Number((3.4 + next() * 4.2).toFixed(2)),
    });
  }
  return stars;
}

const CONSTELLATION_BRIDGE_ARCS = buildBridgeArcs();
const NIGHT_SKY_FIELD = buildNightSkyField();

/**
 * Full-width organic night-sky star sign arching in a celestial half-circle dome above the hero
 * sentence, spelling P-E-L-E-N with angled constellations, a deep-sky starfield, and rolling
 * stellar pulsation.
 */
export function HeroConstellationPelen() {
  return (
    <div class="hero-constellation" aria-hidden="true">
      <svg
        class="hero-constellation-svg"
        viewBox="0 0 1440 560"
        preserveAspectRatio="xMidYMin meet"
      >
        <defs>
          <filter id="pelen-star-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="4.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <radialGradient id="pelen-star-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.72" />
            <stop offset="50%" stop-color="var(--primary)" stop-opacity="0.18" />
            <stop offset="100%" stop-color="var(--primary)" stop-opacity="0" />
          </radialGradient>
        </defs>

        {/* Deep-sky night starfield scattered organically across the celestial vault */}
        <g class="constellation-starfield">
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
                  class="sky-field-star"
                  style={{
                    "animation-delay": `${s.delaySec}s`,
                    "animation-duration": `${s.durationSec}s`,
                  }}
                />
              ) : (
                <circle
                  cx={s.x}
                  cy={s.y}
                  r={s.r}
                  fill={fill}
                  opacity={s.opacity}
                  class="sky-field-star"
                  style={{
                    "animation-delay": `${s.delaySec}s`,
                    "animation-duration": `${s.durationSec}s`,
                  }}
                />
              );
            }}
          </For>
        </g>

        {/* Subtle celestial ecliptic dome arc anchoring the five constellations in the sky */}
        <path
          d="M 48 486 Q 720 -26 1392 486"
          fill="none"
          stroke="var(--primary)"
          stroke-width="0.9"
          stroke-dasharray="2 12"
          opacity="0.2"
        />

        {/* Delicate curved astronomical filaments linking P -> E -> L -> E -> N */}
        <g class="constellation-bridges">
          <For each={CONSTELLATION_BRIDGE_ARCS}>
            {(d) => (
              <path
                d={d}
                fill="none"
                stroke="var(--info, var(--primary))"
                stroke-width="0.95"
                stroke-dasharray="3 9"
                opacity="0.26"
              />
            )}
          </For>
        </g>

        {/* Five angled constellation letterforms with rolling organic pulsation */}
        <For each={PELEN_CONSTELLATION}>
          {(letter, letterIdx) => (
            <g
              class="constellation-letter"
              style={{ "animation-delay": `${letter.delaySec}s` }}
            >
              {/* Glowing base constellation edges + traveling starlight pulse */}
              <For each={letter.edges}>
                {([fromId, toId], edgeIdx) => {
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
                        stroke-width="4"
                        stroke-linecap="round"
                        opacity="0.16"
                        filter="url(#pelen-star-glow)"
                      />
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke="var(--primary)"
                        stroke-width="1.35"
                        stroke-linecap="round"
                        class="constellation-edge"
                      />
                      <line
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke="var(--foreground)"
                        stroke-width="1.55"
                        stroke-linecap="round"
                        stroke-dasharray="20 142"
                        class="constellation-pulse"
                        style={{ "animation-delay": `${letter.delaySec + edgeIdx() * 0.24}s` }}
                      />
                    </>
                  );
                }}
              </For>

              {/* Star nodes of three astronomical magnitudes */}
              <For each={letter.stars}>
                {(star, starIdx) => {
                  const twinkleDelay = `${((letterIdx() * 0.71 + starIdx() * 0.47) % 4.9).toFixed(2)}s`;
                  const twinkleDur = `${(3.7 + ((letterIdx() + starIdx()) % 4) * 0.65).toFixed(2)}s`;
                  return (
                    <g
                      class="constellation-node"
                      style={{
                        "animation-delay": twinkleDelay,
                        "animation-duration": twinkleDur,
                      }}
                    >
                      {star.mag === 1 && (
                        <>
                          <circle
                            cx={star.x}
                            cy={star.y}
                            r="22"
                            fill="url(#pelen-star-halo)"
                            class="constellation-halo"
                            style={{ "animation-delay": `${letter.delaySec}s` }}
                          />
                          <circle
                            cx={star.x}
                            cy={star.y}
                            r="10.5"
                            fill="none"
                            stroke="var(--primary)"
                            stroke-width="0.9"
                            opacity="0.48"
                            class="constellation-ring"
                            style={{ "animation-delay": `${letter.delaySec}s` }}
                          />
                          <path
                            d={starPath(star.x, star.y, 12.2, 2.55)}
                            fill="var(--foreground)"
                            filter="url(#pelen-star-glow)"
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
                            fill="url(#pelen-star-halo)"
                            opacity="0.7"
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
                            fill="url(#pelen-star-halo)"
                            opacity="0.52"
                          />
                          <circle cx={star.x} cy={star.y} r="2.45" fill="var(--primary)" />
                          <circle cx={star.x} cy={star.y} r="1.25" fill="var(--foreground)" />
                        </>
                      )}
                    </g>
                  );
                }}
              </For>
            </g>
          )}
        </For>
      </svg>
    </div>
  );
}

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

function ringStroke(tone: "primary" | "info" | "fg"): string {
  if (tone === "primary") return "var(--primary)";
  if (tone === "info") return "var(--info, var(--primary))";
  return "var(--foreground)";
}

/**
 * Autonomous, living 3D Celestial Armillary Gyroscope nestled beneath the P-E-L-E-N star arch.
 * True perspective-projected tilted armillary rings wrap behind and in front of a dual-shell
 * crystal (outer icosahedron + counter-rotating inner octahedron diamond) around a pulsar core.
 * Purely sculptural: responds smoothly to pointer gravity and scroll depth with zero click gimmick.
 */
export function HeroCelestialCore() {
  const [frame, setFrame] = createSignal(projectCelestialCore(0.42, 0.58, 0.14, 0.8));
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
      setFrame(projectCelestialCore(0.42, 0.58, 0.14, 0.8));
    };

    const tick = (now: number) => {
      rafId = 0;
      if (reduced || !inView || document.visibilityState === "hidden") return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const scrollFactor = (window.scrollY || 0) * 0.0024;
      rx += dt * 0.22;
      ry += dt * 0.34;
      rz += dt * 0.08;
      t += dt;

      tiltX += (targetTiltX - tiltX) * Math.min(1, dt * 4.2);
      tiltY += (targetTiltY - tiltY) * Math.min(1, dt * 4.2);

      setFrame(
        projectCelestialCore(
          rx + tiltY * 0.52 + scrollFactor * 0.6,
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
    <div ref={(el) => { hostEl = el; }} class="hero-celestial-core" aria-hidden="true">
      <svg
        class="hero-celestial-svg"
        viewBox={`0 0 ${CORE_SIZE} ${CORE_SIZE}`}
      >
        <defs>
          <radialGradient id="pelen-core-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.3" />
            <stop offset="48%" stop-color="var(--chart-3, var(--info))" stop-opacity="0.09" />
            <stop offset="100%" stop-color="var(--primary)" stop-opacity="0" />
          </radialGradient>

          <filter id="pelen-core-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <circle cx={CORE_C} cy={CORE_C} r="138" fill="url(#pelen-core-halo)" />

        {/* Back hemispheres of the 3 tilted 3D armillary rings (passing behind the crystal) */}
        <g class="geo-armillary-back">
          <For each={frame().rings}>
            {(ring) => (
              <>
                {ring.backD && (
                  <path
                    d={ring.backD}
                    fill="none"
                    stroke={ringStroke(ring.tone)}
                    stroke-width="0.95"
                    stroke-dasharray={ring.dashed ? "3 6" : undefined}
                    opacity="0.22"
                  />
                )}
                {!ring.node.front && (
                  <circle
                    cx={ring.node.x.toFixed(1)}
                    cy={ring.node.y.toFixed(1)}
                    r={ring.node.r}
                    fill={ringStroke(ring.tone)}
                    opacity="0.38"
                  />
                )}
              </>
            )}
          </For>
        </g>

        {/* Dual-shell 3D crystal: outer icosahedron + counter-rotating inner octahedron */}
        <g class="geo-polyhedron">
          {/* Inner counter-rotating octahedron diamond */}
          <g filter="url(#pelen-core-glow)" opacity="0.58">
            <For each={frame().innerEdges}>
              {(edge) => (
                <line
                  x1={edge.x1.toFixed(1)}
                  y1={edge.y1.toFixed(1)}
                  x2={edge.x2.toFixed(1)}
                  y2={edge.y2.toFixed(1)}
                  stroke="var(--primary)"
                  stroke-width={(edge.strokeWidth * 1.9).toFixed(2)}
                  stroke-linecap="round"
                  opacity={(edge.opacity * 0.72).toFixed(2)}
                />
              )}
            </For>
          </g>
          <g>
            <For each={frame().innerEdges}>
              {(edge) => (
                <line
                  x1={edge.x1.toFixed(1)}
                  y1={edge.y1.toFixed(1)}
                  x2={edge.x2.toFixed(1)}
                  y2={edge.y2.toFixed(1)}
                  stroke="var(--primary)"
                  stroke-width={edge.strokeWidth.toFixed(2)}
                  stroke-linecap="round"
                  opacity={(edge.opacity * 0.9).toFixed(2)}
                />
              )}
            </For>
          </g>

          {/* Outer icosahedron glow + crisp facets */}
          <g filter="url(#pelen-core-glow)" opacity="0.46">
            <For each={frame().outerEdges}>
              {(edge) => (
                <line
                  x1={edge.x1.toFixed(1)}
                  y1={edge.y1.toFixed(1)}
                  x2={edge.x2.toFixed(1)}
                  y2={edge.y2.toFixed(1)}
                  stroke="var(--primary)"
                  stroke-width={(edge.strokeWidth * 2).toFixed(2)}
                  stroke-linecap="round"
                  opacity={(edge.opacity * 0.42).toFixed(2)}
                />
              )}
            </For>
          </g>
          <g>
            <For each={frame().outerEdges}>
              {(edge) => (
                <line
                  x1={edge.x1.toFixed(1)}
                  y1={edge.y1.toFixed(1)}
                  x2={edge.x2.toFixed(1)}
                  y2={edge.y2.toFixed(1)}
                  stroke="var(--foreground)"
                  stroke-width={edge.strokeWidth.toFixed(2)}
                  stroke-linecap="round"
                  opacity={(edge.opacity * 0.82).toFixed(2)}
                />
              )}
            </For>
          </g>
          <g>
            <For each={frame().outerVertices}>
              {(v) => (
                <circle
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
          </g>

          {/* Pulsar star singularity at the dead center */}
          <path
            d={starPath(CORE_C, CORE_C, 10.5, 2.3)}
            fill="var(--foreground)"
            filter="url(#pelen-core-glow)"
            class="geo-core-star"
          />
          <circle cx={CORE_C} cy={CORE_C} r="2.2" fill="var(--primary)" />
        </g>

        {/* Front hemispheres of the 3 tilted 3D armillary rings (sweeping cleanly in front) */}
        <g class="geo-armillary-front">
          <For each={frame().rings}>
            {(ring) => (
              <>
                {ring.frontD && (
                  <path
                    d={ring.frontD}
                    fill="none"
                    stroke={ringStroke(ring.tone)}
                    stroke-width="1.25"
                    stroke-dasharray={ring.dashed ? "3 6" : undefined}
                    opacity="0.72"
                  />
                )}
                {ring.node.front && (
                  <>
                    <circle
                      cx={ring.node.x.toFixed(1)}
                      cy={ring.node.y.toFixed(1)}
                      r={(ring.node.r * 2.2).toFixed(2)}
                      fill="var(--primary)"
                      opacity="0.24"
                    />
                    <circle
                      cx={ring.node.x.toFixed(1)}
                      cy={ring.node.y.toFixed(1)}
                      r={ring.node.r}
                      fill="var(--foreground)"
                      stroke={ringStroke(ring.tone)}
                      stroke-width="0.9"
                    />
                  </>
                )}
              </>
            )}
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
