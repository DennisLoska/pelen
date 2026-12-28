const SHA256_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
] as const;

function rotateRight(word: number, bits: number): number {
  return (word >>> bits) | (word << (32 - bits));
}

function sha256Hex(bytes: Uint8Array): string {
  const size = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(size);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const data = new DataView(padded.buffer);
  data.setBigUint64(size - 8, BigInt(bytes.length) * 8n);

  let hash: readonly number[] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const words = new Uint32Array(64);
  for (let offset = 0; offset < size; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      words[i] = data.getUint32(offset + i * 4);
    }
    for (let i = 16; i < 64; i += 1) {
      const earlier = words[i - 15]!;
      const later = words[i - 2]!;
      const small0 = rotateRight(earlier, 7) ^ rotateRight(earlier, 18) ^ (earlier >>> 3);
      const small1 = rotateRight(later, 17) ^ rotateRight(later, 19) ^ (later >>> 10);
      words[i] = words[i - 16]! + small0 + words[i - 7]! + small1;
    }

    let [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = hash;
    for (let i = 0; i < 64; i += 1) {
      const big1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const first = h + big1 + choose + SHA256_CONSTANTS[i]! + words[i]!;
      const big0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      h = g;
      g = f;
      f = e;
      e = (d + first) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (first + big0 + majority) >>> 0;
    }
    hash = [a, b, c, d, e, f, g, h].map((word, i) => (hash[i]! + word) >>> 0);
  }
  return hash.map((word) => word.toString(16).padStart(8, "0")).join("");
}

/**
 * Derives a deterministic, privacy-safe Prompt Cache key scoped to a principal and Chat Session.
 *
 * Uses Web Crypto `SHA-256` when available and falls back to a byte-identical pure-JS SHA-256
 * implementation so Web-standard runtimes without `crypto.subtle` produce the same digest without
 * leaking raw principal or session identifiers.
 *
 * @param scope - Principal lock scope string, or a symbol normalized as `"default"`.
 * @param sessionId - Chat Session identifier.
 * @returns Resolves to a 43-character ASCII key of the form `pelen-chat-<32 lowercase hex chars>`.
 * @internal
 */
export async function deriveChatPromptCacheKey(
  scope: string | symbol,
  sessionId: string,
): Promise<string> {
  const principalScope = typeof scope === "string" ? scope : "default";
  const input = `pelen:chat:v1\0${principalScope}\0${sessionId}`;
  const bytes = new TextEncoder().encode(input);
  const subtle = globalThis.crypto?.subtle;
  const hex =
    typeof subtle?.digest === "function"
      ? Array.from(new Uint8Array(await subtle.digest("SHA-256", bytes)), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("")
      : sha256Hex(bytes);
  return `pelen-chat-${hex.slice(0, 32)}`;
}
