# One setup file sets the lanes

## Rule

Seeds and run counts are set in one setup file per package, never in individual tests. The pull
request lane uses a fixed seed and 100 runs. The nightly lane takes a new seed from the workflow,
prints it, and runs the unit and integration tests with many more cases: 10,000 runs with a time
limit in fast-check, 5,000 examples in Hypothesis.

## Why

A fixed seed makes a pull request failure repeatable on every machine, but it also means every pull
request checks the same 100 cases. The nightly run is where new cases are found, so its seed must
change each night and be printed, or a nightly failure cannot be replayed. Settings scattered through
tests drift apart and silently turn the nightly lane off for some properties.

The seed is created once by the workflow, not in the setup file: Vitest runs setup files once per
test file, so a seed drawn there would differ between files and could not be replayed with one value.

## Wrong

```ts
// In a test: a private run count, and a seed nobody can find again.
test.prop([fc.string()], { numRuns: 1000 })('slug is idempotent', (s) => {
  /* ... */
});
```

## Right: fast-check with Vitest

```ts
// test/src/property-lanes.ts, listed in setupFiles of the unit and integration projects.
import { fc } from '@fast-check/vitest';

/** The pull-request seed. Any constant; change it only on purpose. */
const PULL_REQUEST_SEED = 20261206;

if (process.env.PROPERTY_LANE === 'nightly') {
  // Number('') is 0, so check the text: an unset or empty seed must fail, not run seed 0 every night.
  const raw = (process.env.PROPERTY_SEED ?? '').trim();
  if (!/^-?\d+$/.test(raw)) throw new Error('PROPERTY_SEED must be an integer for nightly');
  fc.configureGlobal({ seed: Number(raw), numRuns: 10_000, interruptAfterTimeLimit: 120_000 });
} else {
  fc.configureGlobal({ seed: PULL_REQUEST_SEED, numRuns: 100 });
}
```

```yaml
# Nightly workflow step. The seed is printed before the run, so a failure can always be replayed.
- name: Property tests, nightly lane
  run: |
    PROPERTY_SEED=$(( (RANDOM << 15) | RANDOM ))
    echo "property seed: $PROPERTY_SEED"
    PROPERTY_LANE=nightly PROPERTY_SEED=$PROPERTY_SEED pnpm test:unit
    PROPERTY_LANE=nightly PROPERTY_SEED=$PROPERTY_SEED pnpm test:integration
```

- `fc.configureGlobal` replaces every earlier global setting, so set all of them in one call.
- Give the nightly Vitest run a `testTimeout` above the time limit, or Vitest stops the test first.
- `@fast-check/vitest` reports each `test.prop` title with ` (with seed=<n>)` added, so the seed is
  also in the test report.

## Right: Hypothesis with pytest

```python
# test/conftest.py. pytest loads conftest files only from the test folders' ancestors, so it sits at
# test/ rather than test/src/. The built-in "ci" profile loads by itself when CI is set.
from hypothesis import settings

settings.register_profile(
    "nightly",
    max_examples=5000,
    derandomize=False,
    deadline=None,
    print_blob=True,
)
```

```yaml
- name: Property tests, nightly lane
  run: |
    PROPERTY_SEED=$(( (RANDOM << 15) | RANDOM ))
    echo "property seed: $PROPERTY_SEED"
    pytest test/unit test/integration --hypothesis-profile=nightly --hypothesis-seed="$PROPERTY_SEED"
```

On pull requests run plain `pytest` with `CI` set; the `ci` profile derandomizes each test from a
hash of its own code, so the cases repeat until the test changes.
