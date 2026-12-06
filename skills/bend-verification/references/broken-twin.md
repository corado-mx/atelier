# Every model has a broken twin that the check must reject

## Rule

For each model, keep a twin in `test/formal/broken/<Rule>/`:

| File          | Holds                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `<Rule>.bend` | The model with one planted bug the law exists to catch, such as a removed gate check or two steps swapped |
| `LAWS.bend`   | The real laws, unchanged except the line that imports the model                                           |
| `PROOF.bend`  | The real proofs, unchanged except the import line                                                         |
| `BUG.md`      | A first line `law: <name>` naming the law that must fail, then one sentence on what was broken            |

CI runs the check on every twin and fails the build unless the twin exits 1, prints
`SOME PROOFS FAIL`, and names the law from `BUG.md`; a parse or type error prints the same verdict, so
the law name is what shows the twin failed for its planted bug. CI also fails if a twin's laws differ
from `test/formal/LAWS.bend` in anything but import lines.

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
    BUG.md              # "law: stable_needs_every_gate", then "can_promote ignores the e2e gate."
```
