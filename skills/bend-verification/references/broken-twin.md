# Every model has a broken twin that the check must reject

## Rule

For each model, keep a twin in `test/formal/broken/<Rule>/`:

| File          | Holds                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `<Rule>.bend` | The model with one planted bug the law exists to catch, such as a removed gate check or two steps swapped |
| `LAWS.bend`   | The real laws, unchanged except the line that imports the model                                           |
| `PROOF.bend`  | The real proofs, unchanged except the import line                                                         |
| `BUG.md`      | One sentence: what was broken, and which law must fail because of it                                      |

CI runs the check on every twin and fails the build if a twin passes. It also fails if a twin's laws
differ from `test/formal/LAWS.bend` in anything but import lines. When a twin is added, a person reads
its failure once to confirm it names the law in `BUG.md` and is not a type or parse error.

## Why

A check that has never been seen to fail proves nothing. A model edited until the proof goes through
can lose the very step the law guards, and the proof keeps passing. The twin shows, on every pull
request, that the law and proof can still tell a correct model from a broken one.

## Wrong

```text
test/formal/
  LAWS.bend
  PROOF.bend
  ReleaseGate.bend      # proven, and never once seen to reject a broken gate
```

## Right

```text
test/formal/
  LAWS.bend
  PROOF.bend
  ReleaseGate.bend
  broken/ReleaseGate/
    ReleaseGate.bend    # can_promote skips the e2e gate
    LAWS.bend           # same laws, imports this folder's model
    PROOF.bend          # same proofs, imports this folder's laws
    BUG.md              # "can_promote ignores the e2e gate; stable_needs_every_gate must fail."
```
