/**
 * stablify - deterministic JSON.stringify with sorted object keys.
 *
 *   stablify({ b: 1, a: [2, 1] })              // '{"a":[2,1],"b":1}'
 *   stablify(value, { space: 2 })              // pretty-printed, keys sorted
 *   stablify(value, { cycles: true })          // circular refs become "__cycle__"
 *
 * Default output is byte-identical to fast-json-stable-stringify.
 */

/** What a custom comparator receives for each of the two keys being compared. */
export interface CompareEntry {
  key: string;
  value: unknown;
}

/** Custom key order, same signature as fast-json-stable-stringify's `cmp`. */
export type Comparator = (a: CompareEntry, b: CompareEntry) => number;

/** A `JSON.stringify`-style replacer function. `this` is the object that holds the key. */
export type ReplacerFunction = (this: any, key: string, value: any) => any;

export interface StablifyOptions {
  /** Custom key order. Receives `{ key, value }` for both keys. Default: sort keys by UTF-16 code unit, like `Array.prototype.sort()`. */
  cmp?: Comparator;
  /** `true`: write circular references as `"__cycle__"`. `false` (default): throw a `TypeError`. */
  cycles?: boolean;
  /** Indentation, exactly like the third argument of `JSON.stringify`. */
  space?: string | number;
  /** A function or a list of allowed keys, exactly like the second argument of `JSON.stringify`. */
  replacer?: ReplacerFunction | readonly (string | number)[] | null;
  /**
   * What to do with BigInt values:
   * - `'throw'` (default) throws a `TypeError`, like `JSON.stringify`
   * - `'string'` writes them as JSON strings: `"123"`
   * - `'number'` writes the digits as a JSON number: `123` (may lose precision when parsed back with `JSON.parse`)
   */
  bigint?: 'throw' | 'string' | 'number';
}

type BigIntMode = 'throw' | 'string' | 'number';

const CYCLE = '"__cycle__"';
const objectProto = Object.prototype;
const isArray = Array.isArray;
const keysOf = Object.keys;
const getProto = Object.getPrototypeOf;
const jsonQuote = JSON.stringify as (s: string) => string;
// Characters JSON.stringify would escape. Most strings have none, and a regex test is cheaper than escaping.
const NEEDS_ESCAPE = /["\\\u0000-\u001f\ud800-\udfff]/;

function quote(s: string): string {
  return NEEDS_ESCAPE.test(s) ? jsonQuote(s) : '"' + s + '"';
}

function cycleError(): TypeError {
  return new TypeError('stablify: Converting circular structure to JSON (pass { cycles: true } to write circular references as "__cycle__")');
}

function bigintToJSON(n: bigint, mode: BigIntMode): string {
  if (mode === 'string') return '"' + n + '"';
  if (mode === 'number') return '' + n;
  throw new TypeError("stablify: Do not know how to serialize a BigInt (pass { bigint: 'string' } or { bigint: 'number' })");
}

/** new Number(1), new String('a'), new Boolean(true), Object(1n) become their primitive, like JSON.stringify. */
function unbox(node: object): unknown {
  if (node instanceof Number) return Number(node);
  if (node instanceof String) return String(node);
  if (node instanceof Boolean) return node.valueOf();
  if (typeof BigInt === 'function' && node instanceof BigInt) return node.valueOf();
  return node;
}

function keyComparator(cmp: Comparator, node: any): (a: string, b: string) => number {
  return (a, b) => cmp({ key: a, value: node[a] }, { key: b, value: node[b] });
}

/**
 * Sorts keys in place by UTF-16 code unit (same order as `Array.prototype.sort()` with no comparator).
 * A plain insertion sort beats the built-in sort for the small key counts most objects have.
 */
function sortKeys(keys: string[]): string[] {
  const n = keys.length;
  if (n > 24) return keys.sort();
  for (let i = 1; i < n; i++) {
    const k = keys[i]!;
    let j = i - 1;
    if (keys[j]! <= k) continue;
    do {
      keys[j + 1] = keys[j]!;
      j--;
    } while (j >= 0 && keys[j]! > k);
    keys[j + 1] = k;
  }
  return keys;
}

/** The common case: no `space`, no `replacer`. Kept separate so it stays small and fast. */
function compact(value: unknown, cmp: Comparator | undefined, cycles: boolean, bigint: BigIntMode): string | undefined {
  const stack: object[] = [];

  function ser(node: any, key: string | number): string | undefined {
    switch (typeof node) {
      case 'string':
        return quote(node);
      case 'number':
        return isFinite(node) ? '' + node : 'null';
      case 'boolean':
        return node ? 'true' : 'false';
      case 'object':
        if (node === null) return 'null';
        break;
      case 'bigint':
        if (typeof (node as any).toJSON === 'function') return ser2((node as any).toJSON('' + key));
        return bigintToJSON(node, bigint);
      default:
        return undefined; // undefined, function, symbol
    }
    if (typeof node.toJSON === 'function') return ser2(node.toJSON('' + key));
    return obj(node);
  }

  /** Serializes a value returned by toJSON (which is not checked for toJSON again). */
  function ser2(node: any): string | undefined {
    switch (typeof node) {
      case 'object':
        return node === null ? 'null' : obj(node);
      case 'bigint':
        return bigintToJSON(node, bigint);
      default:
        return ser(node, '');
    }
  }

  function obj(node: any): string | undefined {
    if (isArray(node)) {
      if (stack.indexOf(node) !== -1) {
        if (cycles) return CYCLE;
        throw cycleError();
      }
      stack.push(node);
      let out = '[';
      for (let i = 0; i < node.length; i++) {
        if (i) out += ',';
        const v = ser(node[i], i);
        out += v === undefined ? 'null' : v;
      }
      stack.pop();
      return out + ']';
    }

    const proto = getProto(node);
    if (proto !== objectProto && proto !== null) {
      const prim = unbox(node);
      if (prim !== node) return ser2(prim);
    }

    if (stack.indexOf(node) !== -1) {
      if (cycles) return CYCLE;
      throw cycleError();
    }
    stack.push(node);
    const keys = keysOf(node);
    if (cmp) keys.sort(keyComparator(cmp, node));
    else sortKeys(keys);
    let out = '';
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      const v = ser(node[k], k);
      if (v === undefined) continue;
      if (out) out += ',';
      out += quote(k) + ':' + v;
    }
    stack.pop();
    return '{' + out + '}';
  }

  return ser(value, '');
}

function normalizeSpace(space: unknown): string {
  if (space instanceof Number) space = Number(space);
  else if (space instanceof String) space = String(space);
  if (typeof space === 'number') {
    const n = Math.min(10, Math.trunc(space));
    return n >= 1 ? ' '.repeat(n) : '';
  }
  if (typeof space === 'string') return space.slice(0, 10);
  return '';
}

function allowList(list: readonly unknown[]): string[] {
  const out: string[] = [];
  for (let item of list) {
    if (item instanceof Number || item instanceof String) item = String(item);
    if (typeof item === 'number') item = String(item);
    if (typeof item === 'string' && !out.includes(item)) out.push(item);
  }
  return out;
}

/** Follows the JSON.stringify algorithm (toJSON, then replacer, then indentation), with sorted keys. */
function full(value: unknown, opts: StablifyOptions, bigint: BigIntMode): string | undefined {
  const { cmp } = opts;
  const cycles = opts.cycles === true;
  const gap = normalizeSpace(opts.space);
  const replacer = typeof opts.replacer === 'function' ? opts.replacer : undefined;
  const allowed = isArray(opts.replacer) ? allowList(opts.replacer) : undefined;
  const colon = gap ? ': ' : ':';
  const stack: object[] = [];

  function ser(holder: any, key: string, node: any, indent: string): string | undefined {
    if ((typeof node === 'object' && node !== null) || typeof node === 'bigint') {
      const toJSON = node.toJSON;
      if (typeof toJSON === 'function') node = toJSON.call(node, key);
    }
    if (replacer) node = replacer.call(holder, key, node);
    return val(node, indent);
  }

  function val(node: any, indent: string): string | undefined {
    switch (typeof node) {
      case 'string':
        return quote(node);
      case 'number':
        return isFinite(node) ? '' + node : 'null';
      case 'boolean':
        return node ? 'true' : 'false';
      case 'bigint':
        return bigintToJSON(node, bigint);
      case 'object':
        break;
      default:
        return undefined;
    }
    if (node === null) return 'null';
    if (!isArray(node)) {
      const proto = getProto(node);
      if (proto !== objectProto && proto !== null) {
        const prim = unbox(node);
        if (prim !== node) return val(prim, indent);
      }
    }

    if (stack.indexOf(node) !== -1) {
      if (cycles) return CYCLE;
      throw cycleError();
    }
    stack.push(node);
    const inner = indent + gap;
    const parts: string[] = [];

    if (isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const v = ser(node, '' + i, node[i], inner);
        parts.push(v === undefined ? 'null' : v);
      }
    } else {
      let keys: string[];
      if (allowed) keys = allowed.slice();
      else keys = keysOf(node);
      if (cmp) keys.sort(keyComparator(cmp, node));
      else sortKeys(keys);
      for (const k of keys) {
        const v = ser(node, k, node[k], inner);
        if (v !== undefined) parts.push(quote(k) + colon + v);
      }
    }
    stack.pop();

    const [open, close] = isArray(node) ? ['[', ']'] : ['{', '}'];
    if (!parts.length) return open + close;
    if (!gap) return open + parts.join(',') + close;
    return open + '\n' + inner + parts.join(',\n' + inner) + '\n' + indent + close;
  }

  return ser({ '': value }, '', value, '');
}

/**
 * Like `JSON.stringify`, but object keys are always sorted, so equal data always gives the same string.
 *
 * Returns `undefined` (like `JSON.stringify`) when the value itself is `undefined`, a function or a symbol.
 * The second argument can also be a comparator, as in fast-json-stable-stringify.
 */
export function stablify(value: unknown, options?: StablifyOptions | Comparator): string {
  const opts: StablifyOptions = typeof options === 'function' ? { cmp: options } : options ?? {};
  const bigint: BigIntMode = opts.bigint ?? 'throw';
  if (bigint !== 'throw' && bigint !== 'string' && bigint !== 'number') {
    throw new TypeError(`stablify: invalid bigint option: ${String(bigint)}`);
  }
  if (opts.cmp !== undefined && typeof opts.cmp !== 'function') throw new TypeError('stablify: cmp must be a function');
  const simple = opts.replacer == null && normalizeSpace(opts.space) === '';
  // The cast matches JSON.stringify's own typing: undefined only comes back for undefined/function/symbol input.
  return (simple ? compact(value, opts.cmp, opts.cycles === true, bigint) : full(value, opts, bigint)) as string;
}

export default stablify;
