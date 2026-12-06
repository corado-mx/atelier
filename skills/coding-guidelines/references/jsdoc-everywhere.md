# JSDoc with a description on everything in `src/`

Every class, constructor, method (private ones too), function, named arrow function, class field,
and exported type with its members gets a JSDoc block that says what it is for.

**Why.** Agents and people read one declaration at a time. A one-line description that says why the
thing exists saves reading its body, and private members are where intent is hardest to guess.
Anonymous callbacks are exempt.

**Enforced by** `jsdoc/require-jsdoc` with `exemptEmptyConstructors: false`, getters and setters
checked, `publicOnly` unset, and `contexts` for class fields, named arrow functions
(`VariableDeclarator > ArrowFunctionExpression`) and exported interfaces and type aliases with their
members; then `jsdoc/require-description`. Both are scoped to `src/`.

Wrong:

```ts
export class Cache {
  private readonly items = new Map<string, string>();
  constructor(private readonly limit: number) {}
  get(key: string): string | undefined {
    return this.items.get(key);
  }
}
```

Right:

```ts
/** Keeps recent values in memory. */
export class Cache {
  /** Values by key. */
  private readonly items = new Map<string, string>();

  /** Most values kept at once. */
  private readonly limit: number;

  /**
   * Creates an empty cache.
   * @param limit Most values kept at once.
   */
  constructor(limit: number) {
    this.limit = limit;
  }

  /**
   * Reads one value.
   * @param key The value's key.
   * @returns The value, or undefined when absent.
   */
  get(key: string): string | undefined {
    return this.items.get(key);
  }
}
```
