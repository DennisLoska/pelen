const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const srgbChannelToLinear = (channel: number): number =>
  channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

function parseHueDegrees(raw: string): number {
  const token = raw.trim().toLowerCase();
  if (token === "none") return 0;
  if (token.endsWith("deg")) return Number.parseFloat(token.slice(0, -3));
  if (token.endsWith("rad")) return (Number.parseFloat(token.slice(0, -3)) * 180) / Math.PI;
  if (token.endsWith("turn")) return Number.parseFloat(token.slice(0, -4)) * 360;
  if (token.endsWith("grad")) return Number.parseFloat(token.slice(0, -4)) * 0.9;
  return Number.parseFloat(token);
}

function parseOklchToLinearRgb(value: string): readonly [number, number, number] {
  const match = value.match(
    /^oklch\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/)]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/i,
  );
  if (!match) {
    throw new Error(`Unsupported color format: ${value}`);
  }

  const [, rawL, rawC, rawH, rawAlpha] = match;
  if (rawAlpha !== undefined) {
    throw new Error(`Alpha channel is not supported for contrast calculation: ${value}`);
  }

  const lStr = rawL!.trim().toLowerCase();
  const cStr = rawC!.trim().toLowerCase();

  const L =
    lStr === "none"
      ? 0
      : lStr.endsWith("%")
        ? Number.parseFloat(lStr.slice(0, -1)) / 100
        : Number.parseFloat(lStr);
  const C =
    cStr === "none"
      ? 0
      : cStr.endsWith("%")
        ? (Number.parseFloat(cStr.slice(0, -1)) / 100) * 0.4
        : Number.parseFloat(cStr);
  const H = parseHueDegrees(rawH!);

  if (!Number.isFinite(L) || !Number.isFinite(C) || !Number.isFinite(H)) {
    throw new Error(`Invalid OKLCH components in color: ${value}`);
  }

  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const lPrime = L + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = L - 0.1055613458 * a - 0.0638541728 * b;
  const sPrime = L - 0.0894841775 * a - 1.291485548 * b;

  const l = lPrime * lPrime * lPrime;
  const m = mPrime * mPrime * mPrime;
  const s = sPrime * sPrime * sPrime;

  const r = clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bLin = clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);

  return [r, g, bLin];
}

export function parseColorToLinearRgb(value: string): readonly [number, number, number] {
  const trimmed = value.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (/^[0-9a-f]{4}$|^[0-9a-f]{8}$/i.test(hex)) {
      throw new Error(`Alpha channel is not supported for contrast calculation: ${value}`);
    }
    const expanded =
      hex.length === 3
        ? `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
        : hex;
    if (!/^[0-9a-f]{6}$/i.test(expanded)) {
      throw new Error(`Unsupported color format: ${value}`);
    }
    const r = srgbChannelToLinear(Number.parseInt(expanded.slice(0, 2), 16) / 255);
    const g = srgbChannelToLinear(Number.parseInt(expanded.slice(2, 4), 16) / 255);
    const b = srgbChannelToLinear(Number.parseInt(expanded.slice(4, 6), 16) / 255);
    return [r, g, b];
  }

  if (/^oklch\(/i.test(trimmed)) {
    return parseOklchToLinearRgb(trimmed);
  }

  throw new Error(`Unsupported color format: ${value}`);
}

export function relativeLuminance(color: string): number {
  const [r, g, b] = parseColorToLinearRgb(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
