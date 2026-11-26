/** Seeded random generator of JSON-ish values, so failures can be reproduced. */

export function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STRINGS = [
  '', 'a', 'hello world', 'a"b', 'back\\slash', 'line\nbreak', 'tab\t', '\u0000', '\u001f', '\u007f',
  '\ud800', '\udc00x', '😀', 'é', 'ü', '  ', '</script>', 'null', '0', '-1', 'Ω', '中文',
];
const NUMBERS = [
  0, -0, 1, -1, 1.5, -2.25, 42, 1e21, 1e-7, 123456789012, 0.1 + 0.2, NaN, Infinity, -Infinity,
  Number.MAX_VALUE, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER,
];
const PLAIN_KEYS = ['', 'a', 'b', 'B', 'aa', 'ab', 'z', 'key', 'Key', 'é', '😀', 'a b', 'a"b', 'x\ny', 'with\\slash', '$', '_', 'zz', 'émile', '\ud800'];
const INT_KEYS = ['0', '1', '2', '10', '9', '-1', '01', '1.5', '4294967295', '4294967294'];

export interface GenOptions {
  /** Insert object keys already in sorted order and avoid integer-like keys, so JSON.stringify's order matches ours. */
  sortedKeys?: boolean;
  /** Allow boxed primitives (new Number(1)), where we follow JSON.stringify rather than fast-json-stable-stringify. */
  boxed?: boolean;
  /** Allow Map / Set / typed arrays (serialized as plain objects). */
  exotic?: boolean;
}

export function makeGen(seed: number, opts: GenOptions = {}) {
  const r = mulberry32(seed);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const keyPool = opts.sortedKeys ? PLAIN_KEYS : [...PLAIN_KEYS, ...INT_KEYS];

  function prim(): unknown {
    const x = r();
    if (x < 0.3) return pick(STRINGS) + (r() < 0.3 ? Math.floor(r() * 1000) : '');
    if (x < 0.55) return r() < 0.5 ? pick(NUMBERS) : Math.floor(r() * 2000 - 1000) / (r() < 0.5 ? 1 : 7);
    if (x < 0.65) return r() < 0.5;
    if (x < 0.75) return null;
    if (x < 0.82) return undefined;
    if (x < 0.87) return () => 1;
    if (x < 0.9) return Symbol('s');
    if (x < 0.95) return r() < 0.8 ? new Date(Math.floor(r() * 2e12)) : new Date(NaN);
    if (opts.boxed && x < 0.98) return pick([new Number(r() * 10), new String(pick(STRINGS)), new Boolean(r() < 0.5), new Number(NaN)]);
    return pick(STRINGS);
  }

  function obj(depth: number): Record<string, unknown> {
    const n = r() < 0.1 ? Math.floor(r() * 60) : Math.floor(r() * 7);
    let keys: string[] = [];
    for (let i = 0; i < n; i++) keys.push(r() < 0.15 ? pick(keyPool) + '_' + i : pick(keyPool));
    keys = [...new Set(keys)];
    if (opts.sortedKeys) keys.sort();
    const o: Record<string, unknown> = r() < 0.1 ? Object.create(null) : {};
    for (const k of keys) o[k] = gen(depth - 1);
    if (!opts.sortedKeys && r() < 0.05) Object.defineProperty(o, '__proto__', { value: gen(0), enumerable: true, configurable: true, writable: true });
    return o;
  }

  function gen(depth: number): unknown {
    const x = r();
    if (depth <= 0 || x < 0.35) return prim();
    if (x < 0.6) {
      const a = Array.from({ length: Math.floor(r() * 6) }, () => gen(depth - 1));
      if (r() < 0.05) a.length += 2; // holes
      return a;
    }
    if (x < 0.92) return obj(depth);
    if (x < 0.96) {
      const inner = gen(depth - 1);
      return { toJSON: () => inner };
    }
    if (opts.exotic) {
      return pick([
        () => new Map([[1, 2]]),
        () => new Set([1]),
        () => new Uint8Array([3, 1, 2, 9, 10, 11, 12, 13, 14, 15, 16, 17]),
        () => Object.defineProperties(Object.create({ inherited: 1 }), Object.getOwnPropertyDescriptors(obj(depth))),
      ])();
    }
    return obj(depth);
  }

  return gen;
}
