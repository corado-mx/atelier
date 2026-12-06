# Evidence ledger

One row per skill. A skill that does not beat the no-skill baseline is cut.

| Status | Meaning |
|---|---|
| helps | The eval suite shows a positive gain over the no-skill baseline |
| no effect | The gain is zero or negative; the skill is cut or rewritten |
| untested | No full eval run yet; the row names the plan and a date |
| kept for safety | Kept without a measured gain because it guards against harm |

| Skill | Status | Evidence or plan | Cases |
|---|---|---|---|
| `using-atelier` | untested | Run the full suite (3 runs, both arms) through the `run-evals` label by 2026-12-20 | `evals/using-atelier.*` |
| `model-routing` | untested | Local single runs on 2026-12-06 (agent claude-sonnet-5-5, 1 run per arm, Claude Code 2.1.337): `no-roles-file` Δ +1.00 (the baseline guesses reviewer models; the skill asks for `atelier.roles.json`); `behavior` Δ 0.00 (with the roles file in the prompt, the baseline already refuses to substitute). Too few runs to call it "helps"; full run by 2026-12-20 | `evals/model-routing.*` |
| `handoff` | untested | Same run, by 2026-12-20. The behavior case grades the written file: dated, stale-state warning, ruled-out items, done check, no password | `evals/handoff.*` |
| `author-kit-item` | untested | Same run, by 2026-12-20 | `evals/author-kit-item.*` |
