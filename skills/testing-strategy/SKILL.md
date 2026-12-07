---
name: testing-strategy
description: Decides which kind of test covers a change, which folder it goes in and which CI lane runs it, across the whole stack (unit, integration, functional, e2e, property and formal tests, port fakes and their shared contract suites). Use when planning the tests for a feature, package or port, when asked where a test belongs or what runs on pull requests versus nightly, or when a test fails and the cause is not yet known. Not for writing one test test-first, for property-test mechanics, or for Playwright page models.
---

# Testing strategy

Pick the cheapest test that proves the behavior at the boundary where it lives. Each kind has one
folder, one script and one CI lane, so a test's path says what it proves and when it runs.

## Test kinds and folders

```text
<package>/
  src/                production code
  test/
    src/              shared test code: fixtures, builders, fakes, contract suites, page and component models
    unit/             one unit, in-memory adapters, no I/O
    integration/      real adapters (database, file system, HTTP) in containers or temp folders
    functional/       a whole feature through its public interface, real wiring, fakes only at the edges
    e2e/              the deployed system, through a browser or HTTP
    formal/           LAWS.bend and PROOF.bend, only in packages that own a costly rule
```

| Kind        | Proves                                                                 | Uses                                                 | Script             | Lane                                          |
| ----------- | ---------------------------------------------------------------------- | ---------------------------------------------------- | ------------------ | --------------------------------------------- |
| unit        | A domain rule or use case is right                                     | Real domain objects, one fake per port               | `test:unit`        | Every pull request                            |
| integration | An adapter keeps the port's promises on real technology                | Containers or temp folders, real migrations          | `test:integration` | Every pull request                            |
| functional  | A feature works through its CLI command or API                         | Real wiring; fakes only at external edges            | `test:functional`  | Pull requests that touch the feature          |
| e2e         | The deployed system works for a user                                   | A browser or HTTP against a real deploy              | `test:e2e`         | Previews, nightly, after each deploy          |
| property    | A rule holds for generated inputs, not only the examples we thought of | fast-check or Hypothesis inside unit and integration | the kind's script  | Pull request (fixed seed), nightly (new seed) |
| formal      | A costly rule's model holds for every input                            | Bend 2 laws and proofs                               | `test:formal`      | `--check-only` every pull request             |

"Functional" means one feature end to end through its own public interface, in-process, with nothing
deployed. If it needs a deploy, it is e2e; if it swaps a real adapter for a fake inside the feature,
it is unit.

Other kinds (contract, performance, probes) get `test/<kind>/` only when a package needs them.

## Choose by boundary

| Boundary                     | Test                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Domain rule or value object  | Unit, no fakes; add a property test when the rule has a law or many input shapes                                            |
| Use case                     | Unit with the port fakes from `test/src`; assert outcomes, not calls                                                        |
| Port                         | One contract suite in `test/src/contracts/<port>.contract.ts`, run on the fake and the real adapter                         |
| Outbound adapter             | Integration against the real technology; never a stand-in with different behavior                                           |
| Inbound adapter (CLI, HTTP)  | Functional: mapping of input, errors and output through the real wiring                                                     |
| A rule where a bug is costly | A formal law plus its `law:<name>` property; see the `bend-verification` skill                                              |
| UI component or page         | One story per state, component models run against every story, screenshots and tagged e2e specs; see the `ui-testing` skill |

Each layer tests only what it alone can verify. A rule proven in unit tests is not tested again in
e2e; e2e covers the few journeys that only a deploy can prove.

## Fakes and contract suites

- One fake per port, in `test/src/fakes/`, shared by every kind that needs it.
- A fake fails loudly on any method the test did not configure, instead of returning a default.
- Each port has one contract suite that the unit lane runs on the fake and the integration lane runs
  on the real adapter, so the fake cannot drift from the real behavior. Rules and an example are in
  [references/port-contracts.md](references/port-contracts.md).
- Never fake a type you do not own (an ORM session, an HTTP client, a vendor SDK). Wrap it in a port
  you own, fake the port, and integration-test the adapter.

## Property and formal tests

- Property tests live inside `test/unit` and `test/integration`, never in a folder of their own. A
  setup file in `test/src` sets the pull-request and nightly lanes. Mechanics are in the
  `property-testing` skill.
- Formal laws are only for rules where a bug is costly (app lifecycle, grants, the release gate), in
  packages that own such a rule. Each law is paired with a property titled `law:<name>`. See the
  `bend-verification` skill.

## Names and imports

| Rule                                                                                              | Enforced by                                       |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Vitest files end in `.test.ts`, Playwright files in `.spec.ts`, contract suites in `.contract.ts` | The lane globs                                    |
| `src` never imports `test`                                                                        | dependency-cruiser                                |
| A test kind imports only `src` and `test/src`, never another kind's folder                        | dependency-cruiser                                |
| Each kind has its own Vitest or Playwright project and its own script                             | `atelier doctor` (planned; review until it ships) |

Read the package's `package.json` scripts and Vitest config before adding a kind; reuse what exists.

## Python packages

The same folders, kinds and lanes. Only the names change; the setup is in `python-guidelines`.

| TypeScript                              | Python                                                                                                               |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `*.test.ts`                             | `test_*.py`; fixtures in a `conftest.py` inside the lane's folder                                                    |
| `test/src/fakes/`                       | `test/src/<import_name>_testkit/fakes.py`                                                                            |
| `test/src/contracts/<port>.contract.ts` | A `<Port>Contract` class in `test/src/<import_name>_testkit/contracts.py`; each lane's `Test<Adapter>` subclasses it |
| fast-check                              | Hypothesis                                                                                                           |
| dependency-cruiser                      | import-linter (`uv run lint-imports`)                                                                                |
| `pnpm test:unit`                        | `uv run pytest test/unit`: lanes are paths, never markers                                                            |

Test folders hold no `__init__.py`: a top-level `test` package shadows the standard library's own.
pytest runs with `--import-mode=importlib` and has `test/src` on its `pythonpath`.

## When a test fails

Decide whether the product or the test is wrong before editing anything. Never weaken, skip or delete
an assertion to get green. The rules are in [references/failure-rules.md](references/failure-rules.md).

## Writing each test

- Assert outcomes through the public interface: the returned value, the stored state, the published
  event, the error. Not call counts or private state.
- Expected values come from an independent source (a literal, a worked example, the spec), never
  recomputed the way the code does.
- One behavior per test, named for the behavior ("rejects payment when the order is already paid").
- Ask of every assertion: if this behavior broke, would this line fail?
- Tests never touch real config, caches or `.env`; temp folders are removed in `finally`.

## Check

1. Write the plan as a table: each new test file's path, its kind and the lane that runs it. Every
   path must sit in the folder its kind names, with the suffix its runner expects.
2. Run each touched lane's script (`pnpm test:unit`, `pnpm test:integration`, ...) and the import rules
   (`pnpm exec depcruise src test`, or the package's own command); in Python, `uv run pytest test/<kind>`
   and `uv run lint-imports`. All must pass.
3. For each new test, break the behavior it covers once and confirm the test fails, then restore it. A
   test that cannot fail is removed.
