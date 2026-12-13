export interface DemoAssetPayload {
  readonly contentType: string;
  readonly body: string | Uint8Array;
  readonly headers: Record<string, string>;
}

function buildPaletteSvg(title: string, subtitle: string, accentA: string, accentB: string): string {
  const safeTitle = title.replace(/[<>&"']/g, "");
  const safeSubtitle = subtitle.replace(/[<>&"']/g, "");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#111524"/>
      <stop offset="55%" stop-color="#1a2238"/>
      <stop offset="100%" stop-color="#0d101b"/>
    </linearGradient>
    <linearGradient id="glow" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${accentA}" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="${accentB}" stop-opacity="0.85"/>
    </linearGradient>
  </defs>
  <rect width="800" height="600" rx="24" fill="url(#bg)"/>
  <g opacity="0.16" stroke="#94a3b8" stroke-width="1">
    <path d="M0 120H800M0 240H800M0 360H800M0 480H800"/>
    <path d="M160 0V600M320 0V600M480 0V600M640 0V600"/>
  </g>
  <circle cx="620" cy="180" r="140" fill="url(#glow)" opacity="0.22"/>
  <rect x="64" y="72" width="108" height="32" rx="16" fill="${accentA}" opacity="0.22"/>
  <text x="118" y="93" text-anchor="middle" fill="${accentA}" font-family="ui-monospace, monospace" font-size="13" font-weight="600">PELEN AI</text>
  <text x="64" y="176" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="38" font-weight="700">${safeTitle}</text>
  <text x="64" y="218" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="20">${safeSubtitle}</text>
  <rect x="64" y="276" width="672" height="248" rx="16" fill="#0f172a" stroke="#334155" stroke-width="1.5"/>
  <rect x="96" y="316" width="176" height="168" rx="12" fill="${accentA}" opacity="0.25" stroke="${accentA}" stroke-width="1.5"/>
  <rect x="312" y="316" width="176" height="168" rx="12" fill="${accentB}" opacity="0.25" stroke="${accentB}" stroke-width="1.5"/>
  <rect x="528" y="316" width="176" height="168" rx="12" fill="#38bdf8" opacity="0.18" stroke="#38bdf8" stroke-width="1.5"/>
  <text x="184" y="406" text-anchor="middle" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="16" font-weight="600">@pelen/kit/ai</text>
  <text x="400" y="406" text-anchor="middle" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="16" font-weight="600">@pelen/kit/rpc</text>
  <text x="616" y="406" text-anchor="middle" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="16" font-weight="600">@pelen/kit/ui</text>
</svg>`;
}

function buildSynthesizedChimeWav(durationSec = 1.2, sampleRate = 16_000): Uint8Array {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i += 1) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  const freqs = [440, 554.37, 659.25];
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.04);
    const decay = Math.exp(-t * 2.6);
    const env = attack * decay * 0.22;
    let sample = 0;
    for (const freq of freqs) {
      sample += Math.sin(2 * Math.PI * freq * t);
    }
    const clamped = Math.max(-1, Math.min(1, (sample / freqs.length) * env));
    view.setInt16(44 + i * 2, Math.round(clamped * 32_767), true);
  }

  return new Uint8Array(buffer);
}

const SVG_HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "x-content-type-options": "nosniff",
  "cache-control": "public, max-age=3600",
};

const AUDIO_HEADERS = {
  "x-content-type-options": "nosniff",
  "cache-control": "public, max-age=3600",
};

const DEMO_ASSETS: Readonly<Record<string, DemoAssetPayload>> = {
  "pelen-preview.svg": {
    contentType: "image/svg+xml; charset=utf-8",
    body: buildPaletteSvg(
      "Pelen Architecture Preview",
      "Typed tRPC v11 streaming, quota routing & SolidJS UI",
      "#7aa2f7",
      "#bb9af7",
    ),
    headers: SVG_HEADERS,
  },
  "telemetry-overview.svg": {
    contentType: "image/svg+xml; charset=utf-8",
    body: buildPaletteSvg(
      "Host Telemetry Snapshot",
      "Real-time CPU, GPU, RAM & Storage streaming via @pelen/kit/system",
      "#9ece6a",
      "#7dcfff",
    ),
    headers: SVG_HEADERS,
  },
  "ambient-chime.wav": {
    contentType: "audio/wav",
    body: buildSynthesizedChimeWav(),
    headers: AUDIO_HEADERS,
  },
};

export function getDemoAsset(name: string): DemoAssetPayload | undefined {
  if (!Object.hasOwn(DEMO_ASSETS, name)) {
    return undefined;
  }
  return DEMO_ASSETS[name];
}

/** Builds the HTTP response for a demo asset, or a uniform 404 body. */
export function demoAssetResponse(name: string): Response {
  const asset = getDemoAsset(name);
  if (!asset) {
    return new Response(JSON.stringify({ error: { code: "not_found", message: "Asset not found.", retryable: false } }), {
      status: 404,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const payload = typeof asset.body === "string" ? asset.body : new Uint8Array(asset.body);
  return new Response(payload, {
    status: 200,
    headers: { "content-type": asset.contentType, ...asset.headers },
  });
}
