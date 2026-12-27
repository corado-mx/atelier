# Evidence contract

Evidence proves that a check went red for the right reason and then green. Gates read only structured
reports; the walkthrough reads the summaries.

## What counts

Paths here and in requirement files are relative to the app root, `apps/clinic`.

| Kind                     | Report                                            | Produced by                                               |
| ------------------------ | ------------------------------------------------- | --------------------------------------------------------- |
| scenario                 | Playwright JSON reporter, tests tagged `@CLN-n.m` | `scenarios/` on `fake`, `stack` or `candidate`            |
| unit, property, db, arch | JUnit XML from `cargo nextest`                    | the clinic's Rust tests, names include the requirement id |
| proof                    | Kani JSON output                                  | `crates/agenda-core` harnesses                            |
| model                    | Quint run or verify output                        | `spec/models/*.qnt`                                       |
| load                     | k6 summary JSON                                   | `scenarios/load/*.js`                                     |
| component                | Vitest JUnit from Storybook's test addon          | `resources/js` stories                                    |

- **Red** is valid only when a named check mapped to the requirement failed on an assertion. A compile
  error, a crash, a timeout or zero tests run is **invalid** and blocks the gate.
- **Green** needs at least one matching check executed and passed.
- Gates count green only from a CI run at the commit under review, and red only from a CI run at an
  earlier commit of the same branch. The lead pushes the red-tests commit first, waits for its run, then
  pushes the code. `atelier evidence ingest --run <id>` fetches the reports by run id, so the commit and
  target come from the run itself. Local runs are for the walkthrough only.
- Live contract runs against real adapters (Linear, GitHub, Penpot, Sentry) come only from the manually
  dispatched `live-contracts` workflow, in the protected `live` environment that needs the owner's
  approval. Pull request and fork jobs never hold those tokens.

## Where it lives

- CI uploads the raw reports as workflow artifacts.
- `apps/clinic/evidence/<id>/NN-<stage>-<red|green>.json` holds a committed **summary** per moment, made
  only of structured fields: time, stage, requirement ids, target, commit, tool, exit code, counts (run,
  passed, failed), the failing test names, each failure's kind (`assertion`, `compile`, `crash`, `timeout`)
  and a link to the CI run. No free text from the run (assertion messages, output, the command line) is
  ever written, because no pattern list can reliably catch every name or secret in it. The full messages
  stay in the CI run's artifacts.
- `apps/clinic/scripts/evidence.sh` produces the same summary for local walkthrough runs, validates every
  field against its type, and runs the pinned gitleaks over the file before writing; any hit refuses the
  write. CI runs gitleaks over `evidence/` too.

## Synthetic data

Fixtures and scenarios use only the fixed fictitious corpus in `apps/clinic/spec/fixtures/people.json`,
e-mail addresses ending in `.test`, and phone numbers in the reserved range `+52 55 0000 0000` to
`+52 55 0000 9999` (10,000 numbers, enough for the 5,000-patient load check). A CI check rejects anything else in `spec/`, `scenarios/`, `database/` and evidence.
