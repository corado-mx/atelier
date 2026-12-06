# No `#private` fields or methods

Use the TypeScript `private` or `protected` modifier.

**Why.** `#private` names cannot be reached by test helpers or subclasses, break `Proxy`-based fakes,
and differ in behavior from every other member. One privacy model across the codebase keeps classes
predictable; the type checker already enforces `private`.

**Enforced by** ESLint `no-restricted-syntax` on `PrivateIdentifier`, which covers fields and
methods.

Wrong:

```ts
export class Counter {
  #count = 0;
  #bump(): void {
    this.#count += 1;
  }
}
```

Right:

```ts
/** Counts events. */
export class Counter {
  /** Events seen so far. */
  private count = 0;

  /** Adds one event. */
  private bump(): void {
    this.count += 1;
  }
}
```
