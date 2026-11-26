import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import stablify, { stablify as named, type CompareEntry } from '../src/index';
import { makeGen } from './helpers';

const require = createRequire(import.meta.url);
const fjss = require('fast-json-stable-stringify') as (v: unknown, o?: unknown) => string | undefined;

describe('basics', () => {
  it('sorts object keys at every level', () => {
    expect(stablify({ b: 1, a: { d: 1, c: [{ z: 1, y: 2 }] } })).toBe('{"a":{"c":[{"y":2,"z":1}],"d":1},"b":1}');
  });

  it('gives the same string regardless of key insertion order', () => {
    expect(stablify({ a: 1, b: 2, c: 3 })).toBe(stablify({ c: 3, b: 2, a: 1 }));
  });

  it('keeps array order', () => {
    expect(stablify([3, 1, 2])).toBe('[3,1,2]');
  });

  it('handles primitives like JSON.stringify', () => {
    expect(stablify('a"b')).toBe('"a\\"b"');
    expect(stablify(1.5)).toBe('1.5');
    expect(stablify(-0)).toBe('0');
    expect(stablify(NaN)).toBe('null');
    expect(stablify(-Infinity)).toBe('null');
    expect(stablify(true)).toBe('true');
    expect(stablify(null)).toBe('null');
  });

  it('returns undefined for undefined, functions and symbols at the top level', () => {
    expect(stablify(undefined)).toBeUndefined();
    expect(stablify(() => 1)).toBeUndefined();
    expect(stablify(Symbol('x'))).toBeUndefined();
  });

  it('drops undefined/function/symbol object values and writes null in arrays', () => {
    expect(stablify({ a: undefined, b: () => 1, c: Symbol('x'), d: 1 })).toBe('{"d":1}');
    expect(stablify([undefined, () => 1, Symbol('x'), 1])).toBe('[null,null,null,1]');
    expect(stablify({ a: undefined })).toBe('{}');
  });

  it('writes array holes as null', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(stablify([1, , 3])).toBe('[1,null,3]');
  });

  it('escapes strings exactly like JSON.stringify', () => {
    const tricky = ['', '"', '\\', '\n\r\t\b\f', '\u0000\u001f', '\u007f', '\ud800', '\udfff', 'a\ud800b', '😀', ' ', '</script>'];
    for (const s of tricky) {
      expect(stablify(s)).toBe(JSON.stringify(s));
      expect(stablify({ [s]: s })).toBe(`{${JSON.stringify(s)}:${JSON.stringify(s)}}`);
    }
  });

  it('sorts keys by UTF-16 code unit, so "10" comes before "2"', () => {
    expect(stablify({ 2: 'b', 10: 'a', 1: 'c', b: 1, B: 2, é: 3, '': 4 })).toBe('{"":4,"1":"c","10":"a","2":"b","B":2,"b":1,"é":3}');
  });

  it('sorts many keys (built-in sort path) the same way', () => {
    const keys = Array.from({ length: 100 }, (_, i) => `k${(i * 37) % 100}`);
    const o = Object.fromEntries(keys.map((k) => [k, k]));
    const sorted = [...keys].sort();
    expect(stablify(o)).toBe('{' + sorted.map((k) => `"${k}":"${k}"`).join(',') + '}');
  });

  it('handles null-prototype objects', () => {
    const o = Object.assign(Object.create(null), { b: 1, a: 2 });
    expect(stablify(o)).toBe('{"a":2,"b":1}');
  });

  it('only uses own enumerable string keys', () => {
    const o = Object.create({ inherited: 1 });
    o.own = 1;
    Object.defineProperty(o, 'hidden', { value: 1, enumerable: false });
    o[Symbol('s')] = 1;
    expect(stablify(o)).toBe('{"own":1}');
  });

  it('exports the same function as default and named', () => {
    expect(named).toBe(stablify);
  });
});

describe('toJSON', () => {
  it('uses toJSON, like JSON.stringify', () => {
    const d = new Date(Date.UTC(2024, 0, 2, 3, 4, 5, 6));
    expect(stablify({ d })).toBe('{"d":"2024-01-02T03:04:05.006Z"}');
    expect(stablify(new Date(NaN))).toBe('null');
    expect(stablify({ toJSON: () => ({ b: 1, a: 2 }) })).toBe('{"a":2,"b":1}');
  });

  it('passes the property key to toJSON', () => {
    const keys: string[] = [];
    const spy = { toJSON: (k: string) => (keys.push(k), 1) };
    stablify({ x: spy, arr: [spy] });
    stablify(spy);
    expect(keys.sort()).toEqual(['', '0', 'x']);
  });

  it('does not call toJSON on the value returned by toJSON', () => {
    const inner = { toJSON: () => 'inner' };
    expect(stablify({ toJSON: () => inner })).toBe('{}');
    expect(JSON.stringify({ toJSON: () => inner })).toBe('{}');
  });

  it('skips a value whose toJSON returns undefined', () => {
    expect(stablify({ a: { toJSON: () => undefined }, b: 1 })).toBe('{"b":1}');
    expect(stablify([{ toJSON: () => undefined }])).toBe('[null]');
  });

  it('ignores a toJSON that is not a function', () => {
    expect(stablify({ toJSON: 1 })).toBe('{"toJSON":1}');
  });
});

describe('other built-in types', () => {
  it('writes Map, Set and other objects as their own enumerable keys, like JSON.stringify', () => {
    expect(stablify(new Map([[1, 2]]))).toBe('{}');
    expect(stablify(new Set([1]))).toBe('{}');
    expect(stablify(/re/g)).toBe('{}');
    expect(stablify(new Uint8Array([5, 6]))).toBe('{"0":5,"1":6}');
  });

  it('unwraps boxed primitives like JSON.stringify', () => {
    expect(stablify(new Number(3))).toBe('3');
    expect(stablify({ s: new String('x'), b: new Boolean(false), n: new Number(NaN) })).toBe('{"b":false,"n":null,"s":"x"}');
    expect(stablify(Object(5n), { bigint: 'string' })).toBe('"5"');
  });
});

describe('matches fast-json-stable-stringify', () => {
  it('on 5000 random values', () => {
    const gen = makeGen(1, { exotic: true });
    for (let i = 0; i < 5000; i++) {
      const v = gen(6);
      expect(stablify(v)).toBe(fjss(v));
    }
  });

  it('on random top-level primitives', () => {
    const gen = makeGen(2);
    for (let i = 0; i < 2000; i++) {
      const v = gen(0);
      expect(stablify(v)).toBe(fjss(v));
    }
  });

  it('with a key comparator', () => {
    const gen = makeGen(3);
    const reverse = (a: CompareEntry, b: CompareEntry) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0);
    for (let i = 0; i < 1000; i++) {
      const v = gen(5);
      expect(stablify(v, { cmp: reverse })).toBe(fjss(v, { cmp: reverse }));
      expect(stablify(v, reverse)).toBe(fjss(v, reverse));
    }
  });

  it('with a comparator that looks at values', () => {
    const byType = (a: CompareEntry, b: CompareEntry) => {
      const ta = typeof a.value;
      const tb = typeof b.value;
      return ta < tb ? -1 : ta > tb ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    };
    const gen = makeGen(4);
    for (let i = 0; i < 1000; i++) {
      const v = gen(5);
      expect(stablify(v, { cmp: byType })).toBe(fjss(v, { cmp: byType }));
    }
  });

  it('with cycles: true', () => {
    const gen = makeGen(5);
    for (let i = 0; i < 500; i++) {
      const v = { a: gen(4), b: [gen(3)], self: null as unknown, inner: { up: null as unknown } };
      v.self = v;
      v.inner.up = v.inner;
      expect(stablify(v, { cycles: true })).toBe(fjss(v, { cycles: true }));
    }
  });

  it('on the README example', () => {
    const v = { c: 8, b: [{ z: 6, y: 5, x: 4 }, 7], a: 3 };
    expect(stablify(v)).toBe('{"a":3,"b":[{"x":4,"y":5,"z":6},7],"c":8}');
    expect(stablify(v)).toBe(fjss(v));
  });
});

describe('matches JSON.stringify when keys are already sorted', () => {
  const sortedGen = () => makeGen(10, { sortedKeys: true, boxed: true });

  it('compact', () => {
    const gen = sortedGen();
    for (let i = 0; i < 3000; i++) {
      const v = gen(6);
      expect(stablify(v)).toBe(JSON.stringify(v));
    }
  });

  it.each([2, 4, '\t', '--', 0, 20, -3, 'abcdefghijklmnop'])('with space %j', (space) => {
    const gen = sortedGen();
    for (let i = 0; i < 500; i++) {
      const v = gen(5);
      expect(stablify(v, { space })).toBe(JSON.stringify(v, null, space));
    }
  });

  it('with a replacer function', () => {
    const gen = sortedGen();
    const replacer = function (this: any, key: string, value: unknown) {
      if (key === 'a') return undefined;
      if (typeof value === 'number') return value * 2;
      if (typeof value === 'string' && key.length % 2) return `${key}:${value}`;
      if (value === null && Array.isArray(this)) return 'hole';
      return value;
    };
    for (let i = 0; i < 1000; i++) {
      const v = gen(5);
      expect(stablify(v, { replacer })).toBe(JSON.stringify(v, replacer));
      expect(stablify(v, { replacer, space: 2 })).toBe(JSON.stringify(v, replacer, 2));
    }
  });

  it('with an identity replacer (exercises the full path) for unsorted input too', () => {
    const gen = makeGen(11, { exotic: true });
    for (let i = 0; i < 1000; i++) {
      const v = gen(5);
      expect(stablify(v, { replacer: (_k, x) => x })).toBe(fjss(v));
    }
  });

  it('with a key allowlist', () => {
    const gen = sortedGen();
    const list = ['', 'a', 'b', 'key', 'z'];
    for (let i = 0; i < 500; i++) {
      const v = gen(5);
      expect(stablify(v, { replacer: list })).toBe(JSON.stringify(v, list));
      expect(stablify(v, { replacer: list, space: 1 })).toBe(JSON.stringify(v, list, 1));
    }
  });
});

describe('space', () => {
  it('pretty-prints with sorted keys', () => {
    expect(stablify({ b: [1, { d: 1, c: 2 }], a: {} , e: [] }, { space: 2 })).toBe(
      '{\n  "a": {},\n  "b": [\n    1,\n    {\n      "c": 2,\n      "d": 1\n    }\n  ],\n  "e": []\n}',
    );
  });

  it('accepts a string and caps indentation at 10 characters, like JSON.stringify', () => {
    expect(stablify([1], { space: '\t' })).toBe('[\n\t1\n]');
    expect(stablify([1], { space: 100 })).toBe(JSON.stringify([1], null, 100));
    expect(stablify([1], { space: 'x'.repeat(20) })).toBe(JSON.stringify([1], null, 'x'.repeat(20)));
  });

  it('writes empty objects as {} even when all values are dropped', () => {
    expect(stablify({ a: undefined }, { space: 2 })).toBe('{}');
  });

  it('works with cmp', () => {
    expect(stablify({ a: 1, b: 2 }, { space: 1, cmp: (x, y) => (x.key < y.key ? 1 : -1) })).toBe('{\n "b": 2,\n "a": 1\n}');
  });
});

describe('replacer', () => {
  it('is called with the holder as this, the key and the value after toJSON', () => {
    const calls: [unknown, string, unknown][] = [];
    const date = new Date(0);
    const root = { b: [date], a: 1 };
    stablify(root, {
      replacer(this: unknown, key: string, value: unknown) {
        calls.push([this, key, value]);
        return value;
      },
    });
    expect(calls[0]![1]).toBe('');
    expect(calls[0]![2]).toBe(root);
    expect(calls[0]![0]).toEqual({ '': root });
    expect(calls.slice(1)).toEqual([
      [root, 'a', 1],
      [root, 'b', root.b],
      [root.b, '0', '1970-01-01T00:00:00.000Z'],
    ]);
  });

  it('can replace the top-level value', () => {
    expect(stablify({ a: 1 }, { replacer: (k, v) => (k === '' ? [v, v] : v) })).toBe('[{"a":1},{"a":1}]');
  });

  it('can drop keys by returning undefined', () => {
    expect(stablify({ password: 'x', user: 'u' }, { replacer: (k, v) => (k === 'password' ? undefined : v) })).toBe('{"user":"u"}');
  });

  it('accepts an allowlist of keys (strings and numbers) that applies at every level', () => {
    const v = { b: 1, a: { b: 2, c: 3 }, 1: 'one', list: [{ a: 1, z: 1 }] };
    expect(stablify(v, { replacer: ['b', 'a', 1] })).toBe('{"1":"one","a":{"b":2},"b":1}');
    expect(stablify(v, { replacer: ['b', 'a', 1] })).toBe(JSON.stringify(v, ['1', 'a', 'b']));
  });

  it('treats a null replacer as no replacer', () => {
    expect(stablify({ b: 1, a: 2 }, { replacer: null })).toBe('{"a":2,"b":1}');
  });
});

describe('cycles', () => {
  it('throws a clear TypeError by default', () => {
    const o: Record<string, unknown> = { a: 1 };
    o.self = o;
    expect(() => stablify(o)).toThrow(TypeError);
    expect(() => stablify(o)).toThrow(/circular structure.*cycles: true/);
    expect(() => stablify(o, { space: 2 })).toThrow(TypeError);
  });

  it('writes "__cycle__" with cycles: true', () => {
    const o: Record<string, unknown> = { a: 1 };
    o.self = o;
    expect(stablify(o, { cycles: true })).toBe('{"a":1,"self":"__cycle__"}');
    expect(stablify(o, { cycles: true, space: 1 })).toBe('{\n "a": 1,\n "self": "__cycle__"\n}');
  });

  it('detects cycles through arrays (where fast-json-stable-stringify overflows the stack)', () => {
    const a: unknown[] = [1];
    a.push(a);
    expect(() => stablify(a)).toThrow(TypeError);
    expect(stablify(a, { cycles: true })).toBe('[1,"__cycle__"]');
    const o: Record<string, unknown> = { list: [] };
    (o.list as unknown[]).push(o);
    expect(stablify(o, { cycles: true })).toBe('{"list":["__cycle__"]}');
  });

  it('allows the same object in several places when it is not circular', () => {
    const shared = { x: 1 };
    expect(stablify({ a: shared, b: shared, c: [shared, shared] })).toBe('{"a":{"x":1},"b":{"x":1},"c":[{"x":1},{"x":1}]}');
  });

  it('detects cycles created through toJSON', () => {
    const o: Record<string, unknown> = {};
    o.child = { toJSON: () => o };
    expect(() => stablify(o)).toThrow(TypeError);
    expect(stablify(o, { cycles: true })).toBe('{"child":"__cycle__"}');
  });
});

describe('bigint', () => {
  it('throws a TypeError by default, like JSON.stringify', () => {
    expect(() => stablify({ n: 1n })).toThrow(TypeError);
    expect(() => stablify(1n)).toThrow(/BigInt/);
    expect(() => stablify([1n], { space: 2 })).toThrow(TypeError);
  });

  it("writes strings with bigint: 'string'", () => {
    expect(stablify({ n: 12345678901234567890n, m: -1n }, { bigint: 'string' })).toBe('{"m":"-1","n":"12345678901234567890"}');
    expect(stablify([0n], { bigint: 'string', space: 1 })).toBe('[\n "0"\n]');
  });

  it("writes bare digits with bigint: 'number'", () => {
    expect(stablify({ n: 12345678901234567890n }, { bigint: 'number' })).toBe('{"n":12345678901234567890}');
  });

  it('uses BigInt.prototype.toJSON when one is defined', () => {
    const proto = BigInt.prototype as unknown as { toJSON?: () => string };
    proto.toJSON = function (this: bigint) {
      return `big:${this.toString()}`;
    };
    try {
      expect(stablify({ n: 5n })).toBe('{"n":"big:5"}');
      expect(stablify([5n], { space: 0 })).toBe(JSON.stringify([5n]));
      expect(stablify([5n], { space: 2 })).toBe(JSON.stringify([5n], null, 2));
    } finally {
      delete proto.toJSON;
    }
  });

  it('lets a replacer turn BigInts into something else', () => {
    expect(stablify({ n: 7n }, { replacer: (_k, v) => (typeof v === 'bigint' ? Number(v) : v) })).toBe('{"n":7}');
  });

  it('rejects an unknown bigint mode', () => {
    expect(() => stablify(1, { bigint: 'nope' as 'string' })).toThrow(/bigint/);
  });
});

describe('options', () => {
  it('rejects a cmp that is not a function', () => {
    expect(() => stablify({}, { cmp: 1 as never })).toThrow(TypeError);
  });

  it('accepts no options, empty options and undefined', () => {
    expect(stablify({ b: 1, a: 1 }, {})).toBe('{"a":1,"b":1}');
    expect(stablify({ b: 1, a: 1 }, undefined)).toBe('{"a":1,"b":1}');
  });
});
