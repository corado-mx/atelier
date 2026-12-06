# No `enum`

Use an `as const` object and a union type derived from it.

**Why.** An `enum` is not plain JavaScript: it emits runtime code, cannot be stripped by type-only
tools, and numeric enums accept any number. A `const` object gives the same names, real values and
an exact union.

**Enforced by** ESLint `no-restricted-syntax` with the selector `TSEnumDeclaration`. TypeScript's
`erasableSyntaxOnly` would also ban it, but it bans constructor parameter properties too, which the
composition-root style uses, so the lint rule is the guard.

Wrong:

```ts
export enum Status {
  Open = 'open',
  Closed = 'closed',
}
```

Right:

```ts
/** Order states, as values. */
export const Status = { Open: 'open', Closed: 'closed' } as const;

/** One order state. */
export type Status = (typeof Status)[keyof typeof Status];
```
