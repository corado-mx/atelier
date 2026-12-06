# Every disable or `@ts-` comment gives a reason

A lint disable or a TypeScript suppression is allowed only with a written reason, and is removed as
soon as it stops being needed.

**Why.** A bare suppression hides the problem from every later reader. The reason tells the reviewer
what was traded, and stale suppressions fail the lint run instead of piling up.

**Enforced by** `@eslint-community/eslint-comments/require-description`,
`@typescript-eslint/ban-ts-comment` with descriptions required (`@ts-ignore` banned), and
`reportUnusedDisableDirectives: "error"`. A TypeScript suppression also names a ticket id.

Wrong:

```ts
// eslint-disable-next-line @typescript-eslint/consistent-type-assertions
const id = raw as UserId;
// @ts-ignore
legacy.call();
```

Right:

```ts
// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the one cast that brands a validated id
const id = raw as UserId;
// @ts-expect-error COR-412: the vendor types omit call(); remove after upgrading to 3.x
legacy.call();
```
