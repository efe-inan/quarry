export interface Prng {
  next: () => number;
  int: (min: number, max: number) => number;
  pick: <T>(items: readonly T[]) => T;
}

/**
 * Mulberry32 deterministic PRNG so seeded datasets remain reproducible
 * across browsers, tests, and resets.
 */
export function createPrng(seed: number): Prng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    return Math.floor(next() * (max - min + 1)) + min;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array.');
    }
    const index = Math.floor(next() * items.length);
    return items[index] as T;
  };

  return { next, int, pick };
}

/**
 * Generates a stable RFC-4122-shaped UUID from a namespace hex prefix and index.
 */
export function deterministicUuid(namespaceHex8: string, index: number): string {
  const ns = namespaceHex8.replace(/[^0-9a-f]/gi, '').padEnd(8, '0').slice(0, 8).toLowerCase();
  const tail = index.toString(16).padStart(12, '0').slice(-12);
  return `${ns}-0000-4000-8000-${tail}`;
}
