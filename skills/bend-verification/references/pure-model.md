# Keep the model pure and true to the code

## Rule

- The model lives in its own files under `test/formal/` and imports nothing impure: no `@unsafe`, no
  foreign code, no effects. `PROOF.bend` fails if anything it imports uses them, even code no law
  touches.
- Every part of the model names the TypeScript it mirrors, as a comment with the file and function:
  `# mirrors src/release/gate.ts canPromote()`.
- One indivisible step in the code is one step in the model; two awaits in the code are two steps.
- Names come from the code: the model's `can_promote` is the code's `canPromote`.
- The model keeps only what the law talks about. Drop logging, retries and formatting, and say in the
  `PROOF.bend` header what was left out and why.
- Numbers are natural numbers or fixed-width integers. A rule that needs floats, JSON or regular
  expressions does not get a law; give it property tests.

## Why

A proof says nothing about code the model does not describe. A model that merges two steps hides
exactly the interleaving bugs a law is meant to rule out, and a model with invented names cannot be
reviewed against the code. Purity is also a hard requirement of the checker.

## Wrong

```text
# Model of "promotion": one step that checks and moves the tag together, with names nobody can
# find in the code. The TypeScript checks the gates, awaits a registry call, then moves the tag,
# so a gate result that changes in between is invisible here.
def promote_ok(img): ...
```

## Right

```text
# mirrors src/release/gate.ts canPromote(): reads every earlier gate's result for the digest
def can_promote(gates, digest): ...

# mirrors src/release/promote.ts promote(), step 1 of 2: canPromote() is awaited first
# mirrors src/release/promote.ts promote(), step 2 of 2: the tag moves only after step 1 returned true
def promote(state, digest): ...
```

The bodies come from `bend guide`, not from this file.
