# Replay a failure from its seed, then remove the replay

## Rule

1. Copy the failure's replay data from the log: fast-check prints `seed` and `path` (and, for
   commands, a `replayPath`); Hypothesis prints a `@reproduce_failure(...)` line, and the nightly log
   holds the seed the workflow printed.
2. In the fix pull request, add the replay data to that one test only, and confirm it fails on the
   current code.
3. Fix the code. Confirm the replayed test passes, then the whole lane with its normal settings.
4. Remove the replay data before merging. If the shrunk counterexample is worth keeping, add it as a
   plain example test with a name that says what it guards.

## Why

A nightly failure that cannot be reproduced is a flake report, not a bug report. Replaying the exact
case proves the fix covers it. Leaving replay data in place pins the test to one case forever, which
quietly turns a property back into an example test.

## Wrong

```ts
// Replay left in after the fix: this property now checks one case on every run.
test.prop([moves], { seed: -1838290531, path: '74:2:0', endOnFailure: true })(
  'law:stop_leaves_nothing_running',
  check,
);
```

## Right: fast-check

```ts
// In the fix pull request only, then removed before merge.
test.prop([moves], { seed: -1838290531, path: '74:2:0', endOnFailure: true })(
  'law:stop_leaves_nothing_running',
  check,
);

// For a commands test, pass the printed replayPath to fc.commands as well:
fc.commands(commands, { maxCommands: 50, replayPath: 'CDJ:F' });
```

```ts
// Kept after merge, if the case is worth a name of its own.
it('stop after a failed restart leaves nothing running', async () => {
  /* the shrunk counterexample as plain steps */
});
```

## Right: Hypothesis

```python
# In the fix pull request only. Paste the line Hypothesis printed above the test:
@reproduce_failure("6.170.27", b"AXicY2BgAAAABQAB")
@given(...)
def test_stop_leaves_nothing_running(...): ...
```

Or rerun the nightly case without editing the test:
`pytest test/unit -k stop_leaves --hypothesis-profile=nightly --hypothesis-seed=<printed seed>`.
