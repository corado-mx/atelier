# No default exports

Export every value by name, at its declaration.

**Why.** A default export can be imported under any name, so renames do not follow it, search finds
nothing, and auto-import guesses. Named exports keep one name everywhere.

**Enforced by** ESLint `no-restricted-exports` with every `restrictDefaultExports` option, which also
catches `export { x as default }`. Tool config files that require a default export
(`vitest.config.ts`, `eslint.config.js`) are exempt by path.

Wrong:

```ts
export default function parseDuration(text: string): number {
  return Number(text);
}
```

Right:

```ts
/**
 * Turns "90" into seconds.
 * @param text Duration text.
 * @returns Seconds.
 */
export function parseDuration(text: string): number {
  return Number(text);
}
```
