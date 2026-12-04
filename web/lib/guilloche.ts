// Guilloché rosettes: the engraved line patterns of banknotes and coin dies.
// Every agent gets its own die, derived from its name or vault address, so the same agent always draws the same seal.

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** A hypotrochoid that closes on itself, scaled to `radius` around (c, c). */
function trochoid(R: number, r: number, d: number, radius: number, c: number, perLoop: number, phase: number) {
  const loops = r / gcd(R, r);
  const steps = Math.round(loops * perLoop);
  const k = (R - r) / r;
  const scale = radius / (R - r + d);
  let path = "";
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * loops * 2 * Math.PI + phase;
    const x = c + scale * ((R - r) * Math.cos(t) + d * Math.cos(k * t));
    const y = c + scale * ((R - r) * Math.sin(t) - d * Math.sin(k * t));
    path += `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return path + "Z";
}

export interface Rosette {
  paths: string[];
  /** 0 to 360, a hue nudge so seals side by side do not look identical. */
  turn: number;
}

/**
 * A die for `seed`, drawn in a `size` square.
 * `layers` concentric trochoids; `detail` points per loop (keep it low for small seals).
 */
export function rosette(seed: string, size = 100, layers = 3, detail = 90): Rosette {
  const rand = rng(hash(seed.toLowerCase()));
  const c = size / 2;
  const paths: string[] = [];
  for (let i = 0; i < layers; i++) {
    let R = 0;
    let r = 0;
    for (let tries = 0; tries < 40; tries++) {
      R = 13 + Math.floor(rand() * 11);
      r = 4 + Math.floor(rand() * 9);
      const petals = R / gcd(R, r);
      const loops = r / gcd(R, r);
      if (r < R && petals >= 7 && petals <= 23 && loops <= 9) break;
    }
    const d = r * (0.55 + rand() * 0.75);
    const radius = c * (0.96 - i * (0.5 / Math.max(1, layers)));
    paths.push(trochoid(R, r, d, radius, c, detail, rand() * Math.PI));
  }
  return { paths, turn: Math.floor(rand() * 360) };
}
