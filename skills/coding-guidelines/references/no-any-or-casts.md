# No `any`, no unsafe casts

Type unknown input as `unknown` and narrow it with a type guard, a discriminated union or a schema.
Use `satisfies` to check a value against a type without widening it.

**Why.** `any` and `as` switch the type checker off at the exact place a bug enters. A guard proves
the shape at runtime; a cast only claims it.

**Enforced by** typescript-eslint `strict-type-checked` (`no-explicit-any` and the `no-unsafe-*`
rules) and `consistent-type-assertions` with `assertionStyle: "never"` in `src/`. `as const` stays
allowed. A branded-type constructor may cast once, with a disable comment that gives the reason.

Wrong:

```ts
const config = JSON.parse(text) as Config;
function read(input: any): string {
  return input.name;
}
```

Right:

```ts
/**
 * Reports whether a parsed value is a Config.
 * @param value Parsed JSON.
 * @returns True when the value has a string name.
 */
function isConfig(value: unknown): value is Config {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'name') === 'string'
  );
}

const parsed: unknown = JSON.parse(text);
if (!isConfig(parsed)) throw new Error('config.json: "name" must be a string');
```
