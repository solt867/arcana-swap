/**
 * 再現可能なシード付き疑似乱数生成器（Mulberry32 + FNV-1aシードハッシュ）
 */
export interface SeededRng {
  readonly seed: string;
  /** [0, 1) の一様乱数 */
  next(): number;
  /** [0, max) の整数乱数 */
  nextInt(max: number): number;
  /** 配列のコピーをFisher-Yatesシャッフルして返す */
  shuffle<T>(items: readonly T[]): T[];
  /** 配列から1要素をランダムに選ぶ */
  pick<T>(items: readonly T[]): T;
  /** 独立した子RNGを派生させる */
  fork(salt: string): SeededRng;
}

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createRng(seedInput?: string | number): SeededRng {
  const seed =
    seedInput === undefined || seedInput === ''
      ? `seed-${Date.now()}-${Math.floor(Math.random() * 1e9)}`
      : String(seedInput);

  let state = hashSeed(seed) || 0x9e3779b9;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const nextInt = (max: number): number => {
    if (max <= 0) {
      throw new Error(`nextInt max must be positive, got ${max}`);
    }
    return Math.floor(next() * max);
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = nextInt(i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('Cannot pick from empty array');
    }
    return items[nextInt(items.length)];
  };

  const fork = (salt: string): SeededRng => {
    return createRng(`${seed}::${salt}`);
  };

  return {
    seed,
    next,
    nextInt,
    shuffle,
    pick,
    fork,
  };
}
