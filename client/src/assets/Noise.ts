/** Детерминированный шум для процедурных текстур (value noise + fBm). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Тайлящийся value noise с периодом `period` клеток. */
export class TileNoise {
  private grid: Float32Array;
  constructor(private period: number, seed: number) {
    const r = mulberry32(seed);
    this.grid = new Float32Array(period * period);
    for (let i = 0; i < this.grid.length; i++) this.grid[i] = r();
  }
  private g(x: number, y: number): number {
    const p = this.period;
    return this.grid[(((y % p) + p) % p) * p + (((x % p) + p) % p)];
  }
  /** u, v в [0,1) — значение 0..1, бесшовно по краям. */
  sample(u: number, v: number): number {
    const x = u * this.period, y = v * this.period;
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = this.g(xi, yi), b = this.g(xi + 1, yi), c = this.g(xi, yi + 1), d = this.g(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
}

/** Фрактальный шум из нескольких октав (каждая — свой TileNoise). */
export class Fbm {
  private octaves: TileNoise[];
  constructor(basePeriod: number, count: number, seed: number) {
    this.octaves = Array.from({ length: count }, (_, i) => new TileNoise(basePeriod << i, seed + i * 101));
  }
  sample(u: number, v: number): number {
    let sum = 0, amp = 0.5, norm = 0;
    for (const o of this.octaves) { sum += o.sample(u, v) * amp; norm += amp; amp *= 0.5; }
    return sum / norm;
  }
}
