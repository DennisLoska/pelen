/** Default maximum number of entries stored in a {@link CapabilityMemo}. */
export const MAX_CAPABILITY_MEMO_ENTRIES = 256;

/**
 * Bounded FIFO capability memo used by Transports to remember per-model parameter support
 * without unbounded memory growth.
 */
export class CapabilityMemo<T> {
  private readonly entries = new Map<string, T>();
  private readonly maxEntries: number;

  constructor(maxEntries = MAX_CAPABILITY_MEMO_ENTRIES) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError("CapabilityMemo maxEntries must be a positive integer.");
    }
    this.maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    return this.entries.get(key);
  }

  set(key: string, value: T): void {
    if (this.entries.has(key)) {
      this.entries.set(key, value);
      return;
    }
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) {
        this.entries.delete(oldest.value);
      }
    }
    this.entries.set(key, value);
  }

  get size(): number {
    return this.entries.size;
  }
}
