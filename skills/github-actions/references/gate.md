# Gate every pull request workflow with one check job

A pull request workflow with several jobs ends in one job, `check`, that branch protection requires.
It `needs` every other job, runs with `if: ${{ !cancelled() }}`, fails unless each result is
`success`, and then fails on any warning annotation in the run.

## Why

- With plain `needs:`, a failed job makes `check` skip, and GitHub reports a skipped required check
  as passed. The pull request merges red.
- `always()` also runs on a cancelled run and can turn it green; `!cancelled()` does not.
- One required check means adding a job never needs a branch-protection change.
- The annotation scan turns warnings (a deprecated action, a linter warning) into failures.

The scan step lists the jobs of its own run attempt
(`GET /repos/{repo}/actions/runs/{run_id}/attempts/{attempt}/jobs`), fails when the API returns
fewer jobs than ran or any is unfinished, then reads
`GET /repos/{repo}/check-runs/{job_id}/annotations` for each and fails on `warning` or `failure`.
It cannot read its own annotations. It needs `actions: read` and `checks: read`. atelier's
`.github/scripts/check-gate.mjs` is one implementation.

## Wrong

```yaml
check:
  needs: [lint, test]
  runs-on: ubuntu-latest
  steps:
    - run: echo "all green"
```

## Right

```yaml
check:
  name: check
  if: ${{ !cancelled() }}
  needs: [lint, test, scan]
  runs-on: ubuntu-latest
  permissions:
    actions: read # list the jobs of this run
    checks: read # read each job's annotations
  steps:
    - name: Fail unless every job succeeded
      env:
        NEEDS_JSON: ${{ toJSON(needs) }}
      run: |
        failed="$(jq -r 'to_entries[] | select(.value.result != "success") | .key' <<<"$NEEDS_JSON")"
        if [ -n "$failed" ]; then
          echo "::error::Jobs not successful: ${failed//$'\n'/, }"
          exit 1
        fi
    # then the annotation scan described above
```
