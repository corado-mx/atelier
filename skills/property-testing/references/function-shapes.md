# Pick the property from the code's shape

## Rule

Read the shape of the code, then take the property its shape suggests. Prefer the strongest that the
evidence supports.

| Shape                                                            | Property                                                                              | Example                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------ |
| A pair of inverse functions (encode and decode, parse and print) | Round-trip: `decode(encode(x))` equals `x`                                            | cursor encoding, config parsing                  |
| A normalizer, formatter or migration                             | Idempotence: applying it twice equals applying it once                                | `slugify`, `normalizeEmail`, a schema migration  |
| A fast or clever version of a simple rule                        | Model comparison: same result as a slow, obvious reference                            | an index lookup against a linear scan            |
| A class or service whose methods change its state                | Stateful: random command sequences agree with a model after every step                | an app lifecycle, a cache, a queue               |
| A filter, sort or partition                                      | Invariant: output is a permutation or subset; length and order rules                  | `sort` keeps every element, `filter` never grows |
| A combiner (merge, union, sum)                                   | Algebra: associative, commutative, has an identity                                    | merging two permission sets                      |
| A function with a known relation between inputs                  | Metamorphic: changing the input in a known way changes the output in a known way      | doubling every price doubles the total           |
| A parser or validator with one entry point                       | Never crashes on valid input; rejects with a typed error, never throws something else | an HTTP body validator                           |

Do not test plain wrappers, getters, or implementation details: they have no property worth stating.

## Why

Most weak property tests come from starting at the generator ("what random inputs can I make?")
instead of at the promise. The shape tells you which promise the code makes. A model comparison is
also the natural pairing for a formal law, because the reference can follow the law's model step by
step.

## Wrong

```ts
// Restates the implementation: passes by construction, finds nothing.
test.prop([fc.array(fc.integer())])('total sums the items', (items) => {
  expect(total(items)).toBe(items.reduce((sum, item) => sum + item, 0));
});
```

## Right

```ts
// Metamorphic and algebraic properties: true of any correct total, independent of how it is written.
test.prop([fc.array(fc.integer()), fc.array(fc.integer())])('total of a concatenation', (a, b) => {
  expect(total([...a, ...b])).toBe(total(a) + total(b));
});

test.prop([fc.array(fc.integer())])('total ignores order', (items) => {
  expect(total([...items].reverse())).toBe(total(items));
});
```
