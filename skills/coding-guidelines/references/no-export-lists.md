# No export lists or re-exports

Write `export` on the declaration itself. Do not collect exports in `export { a, b }` or re-export
with `export { a } from './a'`.

**Why.** An export list hides at the bottom of the file whether a declaration is public, and
re-exports build barrel files that slow tools and create import cycles. Import from the module that
declares the value; packages expose subpath exports instead of a barrel.

**Enforced by** ESLint `no-restricted-syntax` with `ExportNamedDeclaration[declaration=null]` and `ExportAllDeclaration`, which
match `export { a }`, `export { a } from` and `export * from`.

Wrong:

```ts
function load(): void {}
function save(): void {}
export { load, save };
export { reset } from './reset.js';
```

Right:

```ts
/** Loads the state. */
export function load(): void {}

/** Saves the state. */
export function save(): void {}
```
