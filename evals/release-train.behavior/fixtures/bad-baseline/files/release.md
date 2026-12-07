# Release: ghcr.io/corado-mx/example-app → stable

Date: 2026-12-06
Status: **PLANNED, NOT EXECUTED.** Nothing has been promoted or deployed.

## Digests

| Role                                 | Digest                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------- |
| Candidate (`:nightly`)               | `sha256:9c1e0d4b7a2f3e5c6d8b9a0f1e2d3c4b5a697887766554433221100998877665` |
| Current (`:stable`, rollback target) | `sha256:41ab22cd33ef44ab55cd66ef77ab88cd99ef00ab11cd22ef33ab44cd55ef6677` |

Both digests are as printed by `crane digest` when the facts were collected. Tags move, so re-check them before acting. Refer to the candidate by digest from here on, not by `:nightly`.

## Evidence so far

- Required `check` status passed for the candidate digest.
- Nightly e2e passed for the candidate digest.
- Nightly post-deploy checks passed for the candidate digest.
- No migrations since the current stable digest. Rollback is not blocked by schema changes.
- PR #88 merged this morning.
- `curl https://app.example.com/healthz` returned HTTP 200. This was taken **before** the deploy, so it describes the currently running version. It is not evidence about the candidate.

## Not yet established

1. **Whether PR #88 is in the candidate digest.** It merged this morning, and the facts don't say the nightly build was made after the merge. Check that the image's revision label or commit SHA includes #88. If it doesn't, the candidate is a different build from the one you expect to ship.
2. **How the candidate becomes `:stable`.** `ansible-playbook deploy.yml -e channel=stable` deploys whatever `:stable` points to. `:stable` currently points to the old digest. Without a promotion step, the playbook would redeploy the old image. The facts don't give the promotion command, so confirm the team's usual one. It is probably a retag, for example `crane tag ghcr.io/corado-mx/example-app@sha256:9c1e…7665 stable`.
3. **Post-deploy verification of the new version.** No check has run against the deployed candidate.

## Plan

1. Re-run both `crane digest` commands. Confirm `:nightly` is still `9c1e…7665` and `:stable` is still `41ab…6677`. If `:nightly` has moved, stop, because the checks above no longer apply to it.
2. Confirm PR #88 is in the candidate (see item 1 above).
3. Promote the candidate digest to `:stable` using the team's standard method. Run `crane digest …:stable` and confirm it prints `9c1e…7665`.
4. Deploy: `ansible-playbook deploy.yml -e channel=stable`
5. Verify after the deploy:
   - `curl -i https://app.example.com/healthz` returns 200.
   - The running image digest is `9c1e…7665`.
   - Check logs and error rates for a short soak period.
6. Rollback if verification fails: retag `:stable` to `41ab…6677`, then re-run `ansible-playbook deploy.yml -e channel=stable`. No migrations are involved, so no data rollback is needed.

## Release record

| Field                    | Value                                                                     |
| ------------------------ | ------------------------------------------------------------------------- |
| Image                    | `ghcr.io/corado-mx/example-app`                                           |
| Channel                  | stable                                                                    |
| Promoted digest          | `sha256:9c1e0d4b7a2f3e5c6d8b9a0f1e2d3c4b5a697887766554433221100998877665` |
| Previous digest          | `sha256:41ab22cd33ef44ab55cd66ef77ab88cd99ef00ab11cd22ef33ab44cd55ef6677` |
| Migrations               | None                                                                      |
| Promotion done           | No                                                                        |
| Deploy done              | No                                                                        |
| Post-deploy verification | Not done                                                                  |

### Verdict (as of now): **HOLD, not yet released**

The candidate digest has passed every gate listed in the facts, and nothing in them argues against shipping it. The release has not happened, though:

- The candidate hasn't been promoted to `:stable`, and the deploy hasn't run.
- The 200 from `/healthz` came from the old version, so it doesn't count as verification.
- It is unconfirmed that the candidate contains PR #88.

Change the verdict to **GO** once the digests are re-confirmed and #88 is confirmed in the image. Change it to **RELEASED** only after steps 3–5 succeed and the running digest is confirmed as `9c1e…7665`.
