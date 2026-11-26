# Changelog

All notable changes to this package are documented here. This project follows [Semantic Versioning](https://semver.org/).

## 1.2.0 - Unreleased

Documentation only. No code or behavior changes.

- Rewrote the README: plain wording, a full API reference with options tables, and examples that are checked against the build.
- Package metadata: author, funding link, homepage, repository and issue tracker in `package.json`, and the copyright holder in `LICENSE`.

## 1.0.0 - 2026-11-24

First release.

- `stablify(value, options?)`: `JSON.stringify` with object keys sorted at every level. Default output is byte-identical to `fast-json-stable-stringify` for JSON data.
- `cmp` option for custom key order, with the same `{ key, value }` signature as `fast-json-stable-stringify` (the comparator can also be passed directly as the second argument).
- `cycles` option: circular references throw a clear `TypeError` by default, or become `"__cycle__"`. Cycles through arrays are detected too.
- `space` and `replacer` (function or key allowlist) options that work exactly like `JSON.stringify`'s.
- `bigint` option: `'throw'` (default, like `JSON.stringify`), `'string'` or `'number'`.
- Boxed primitives (`new Number(1)`) are written as their value, like `JSON.stringify`.
- ESM + CommonJS, types included, zero dependencies.
