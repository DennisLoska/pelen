import { deflateSync } from "node:zlib";
import type { TodoAnalytics } from "../../shared/types.ts";

const WIDTH = 640;
const HEIGHT = 320;
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type Rgb = readonly [number, number, number];

const COLORS = {
  bg: [15, 23, 42] as Rgb,
  panel: [20, 30, 51] as Rgb,
  border: [38, 53, 77] as Rgb,
  grid: [31, 45, 69] as Rgb,
  axis: [51, 65, 85] as Rgb,
  emptyBar: [30, 41, 59] as Rgb,
  text: [248, 250, 252] as Rgb,
  muted: [148, 163, 184] as Rgb,
  subtle: [203, 213, 225] as Rgb,
  inbox: [129, 140, 248] as Rgb,
  todo: [56, 189, 248] as Rgb,
  inProgress: [245, 158, 11] as Rgb,
  review: [192, 132, 252] as Rgb,
  done: [52, 211, 153] as Rgb,
  p0: [244, 63, 94] as Rgb,
  p1: [251, 146, 60] as Rgb,
  p2: [56, 189, 248] as Rgb,
  p3: [100, 116, 139] as Rgb,
};

// Compact 5x7 pixel font (each entry is 7 rows of 5-bit bitmasks, MSB on left).
const FONT: Record<string, readonly number[]> = {
  " ": [0, 0, 0, 0, 0, 0, 0],
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  "3": [0x1f, 0x02, 0x04, 0x06, 0x01, 0x11, 0x0e],
  "4": [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "6": [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  "7": [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  "8": [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  ":": [0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00],
  "%": [0x19, 0x19, 0x02, 0x04, 0x08, 0x13, 0x13],
  "-": [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  ".": [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  "/": [0x01, 0x01, 0x02, 0x04, 0x08, 0x10, 0x10],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)), false);
  return chunk;
}

function encodeRgbPng(width: number, height: number, pixels: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0; // deflate compression
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  const rowStride = width * 3;
  const raw = new Uint8Array(height * (1 + rowStride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + rowStride);
    raw[rowStart] = 0; // filter type None
    raw.set(pixels.subarray(y * rowStride, (y + 1) * rowStride), rowStart + 1);
  }
  const idat = new Uint8Array(deflateSync(raw));

  const chunks = [PNG_SIGNATURE, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array(0))];
  const totalLength = chunks.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function setPixel(buf: Uint8Array, x: number, y: number, [r, g, b]: Rgb) {
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return;
  const idx = (y * WIDTH + x) * 3;
  buf[idx] = r;
  buf[idx + 1] = g;
  buf[idx + 2] = b;
}

function fillRect(buf: Uint8Array, x: number, y: number, w: number, h: number, color: Rgb) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(WIDTH, Math.floor(x + w));
  const y1 = Math.min(HEIGHT, Math.floor(y + h));
  const [r, g, b] = color;
  for (let py = y0; py < y1; py++) {
    let idx = (py * WIDTH + x0) * 3;
    for (let px = x0; px < x1; px++) {
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      idx += 3;
    }
  }
}

function fillRoundedRect(buf: Uint8Array, x: number, y: number, w: number, h: number, radius: number, color: Rgb) {
  const r = Math.min(radius, Math.floor(w / 2), Math.floor(h / 2));
  if (r <= 0) {
    fillRect(buf, x, y, w, h, color);
    return;
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.floor(x + w) - 1;
  const y1 = Math.floor(y + h) - 1;
  const rSq = r * r;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      let dx = 0;
      let dy = 0;
      if (px < x0 + r) dx = x0 + r - px;
      else if (px > x1 - r) dx = px - (x1 - r);
      if (py < y0 + r) dy = y0 + r - py;
      else if (py > y1 - r) dy = py - (y1 - r);
      if (dx * dx + dy * dy <= rSq) setPixel(buf, px, py, color);
    }
  }
}

function measureText(text: string, scale: number): number {
  if (!text.length) return 0;
  return (text.length * 6 - 1) * scale;
}

function drawText(buf: Uint8Array, text: string, x: number, y: number, scale: number, color: Rgb) {
  const upper = text.toUpperCase();
  let cursor = Math.floor(x);
  const startY = Math.floor(y);
  for (const ch of upper) {
    const glyph = FONT[ch] ?? FONT[" "];
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits >> (4 - col)) & 1) {
          fillRect(buf, cursor + col * scale, startY + row * scale, scale, scale, color);
        }
      }
    }
    cursor += 6 * scale;
  }
}

export function renderVelocityPng(analytics: TodoAnalytics): Uint8Array {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 3);
  fillRect(pixels, 0, 0, WIDTH, HEIGHT, COLORS.bg);

  // Outer frame card
  fillRoundedRect(pixels, 16, 14, 608, 292, 10, COLORS.border);
  fillRoundedRect(pixels, 17, 15, 606, 290, 9, COLORS.panel);

  // Header
  drawText(pixels, "PELENLOTH VELOCITY", 34, 30, 2, COLORS.text);
  const pct = Math.round(analytics.completionRate * 100);
  const summaryText = `TOTAL:${analytics.total}  DONE:${pct}%`;
  drawText(pixels, summaryText, 606 - measureText(summaryText, 1), 34, 1, COLORS.muted);
  if (analytics.overdueCount > 0) {
    const overdueText = `OVERDUE:${analytics.overdueCount}`;
    drawText(pixels, overdueText, 606 - measureText(overdueText, 1), 48, 1, COLORS.p0);
  }

  // Chart gridlines & baseline
  const chartTop = 82;
  const chartBottom = 220;
  const chartHeight = chartBottom - chartTop;
  for (let i = 0; i < 3; i++) {
    const gy = chartTop + Math.round((chartHeight * i) / 3);
    fillRect(pixels, 34, gy, 572, 1, COLORS.grid);
  }
  fillRect(pixels, 34, chartBottom, 572, 2, COLORS.axis);

  // Status bars: inbox, todo, in_progress, review, done
  const bars: { label: string; count: number; color: Rgb }[] = [
    { label: "INBOX", count: analytics.byStatus.inbox, color: COLORS.inbox },
    { label: "TODO", count: analytics.byStatus.todo, color: COLORS.todo },
    { label: "ACTIVE", count: analytics.byStatus.in_progress, color: COLORS.inProgress },
    { label: "REVIEW", count: analytics.byStatus.review, color: COLORS.review },
    { label: "DONE", count: analytics.byStatus.done, color: COLORS.done },
  ];
  const maxCount = Math.max(1, ...bars.map((bar) => bar.count));
  const barWidth = 74;
  const gap = 36;
  const startX = 63;

  bars.forEach((bar, i) => {
    const bx = startX + i * (barWidth + gap);
    const maxBarHeight = chartHeight - 24;
    const bh = bar.count > 0 ? Math.max(8, Math.round((bar.count / maxCount) * maxBarHeight)) : 3;
    const by = chartBottom - bh;
    if (bar.count > 0) {
      fillRoundedRect(pixels, bx, by, barWidth, bh, 5, bar.color);
      // Flatten bottom corners flush against baseline
      fillRect(pixels, bx, chartBottom - Math.min(5, bh), barWidth, Math.min(5, bh), bar.color);
    } else {
      fillRect(pixels, bx, by, barWidth, bh, COLORS.emptyBar);
    }

    const countText = String(bar.count);
    const countX = bx + Math.floor((barWidth - measureText(countText, 2)) / 2);
    drawText(pixels, countText, countX, by - 18, 2, COLORS.text);

    const labelX = bx + Math.floor((barWidth - measureText(bar.label, 1)) / 2);
    drawText(pixels, bar.label, labelX, chartBottom + 10, 1, COLORS.muted);
  });

  // Priority highlight strip
  const stripX = 34;
  const stripY = 272;
  const stripW = 572;
  const stripH = 14;
  drawText(pixels, "PRIORITY MIX", stripX, 256, 1, COLORS.subtle);
  const p = analytics.byPriority;
  const legendText = `P0:${p.p0}  P1:${p.p1}  P2:${p.p2}  P3:${p.p3}`;
  drawText(pixels, legendText, stripX + stripW - measureText(legendText, 1), 256, 1, COLORS.muted);

  const priorityEntries: { count: number; color: Rgb }[] = [
    { count: p.p0, color: COLORS.p0 },
    { count: p.p1, color: COLORS.p1 },
    { count: p.p2, color: COLORS.p2 },
    { count: p.p3, color: COLORS.p3 },
  ];
  const priorityTotal = priorityEntries.reduce((sum, item) => sum + item.count, 0);
  fillRoundedRect(pixels, stripX, stripY, stripW, stripH, 4, COLORS.emptyBar);
  if (priorityTotal > 0) {
    let cursorX = stripX;
    let remainingCount = priorityTotal;
    for (const item of priorityEntries) {
      if (item.count <= 0) continue;
      const remainingWidth = stripX + stripW - cursorX;
      const segW =
        remainingCount === item.count
          ? remainingWidth
          : Math.max(4, Math.round((item.count / priorityTotal) * stripW));
      const clampedW = Math.min(segW, remainingWidth);
      if (clampedW > 0) {
        fillRect(pixels, cursorX, stripY, clampedW, stripH, item.color);
        cursorX += clampedW;
      }
      remainingCount -= item.count;
    }
  }

  return encodeRgbPng(WIDTH, HEIGHT, pixels);
}
