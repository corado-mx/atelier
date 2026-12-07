# Group runs per ref on pull requests and per commit on main

On pull requests, one concurrency group per ref with `cancel-in-progress: true`. On `main`, one
group per commit, never cancelled.

## Why

A group holds one running and one pending run. A newer pending run replaces the older one, so with a
group per branch on `main`, a push queued behind a running push is dropped without a run: that
commit is never checked. On pull requests only the newest commit matters, so cancelling saves time.

## Wrong

```yaml
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true
```

## Right

```yaml
concurrency:
  group: ci-${{ github.event_name }}-${{ github.event_name == 'pull_request' && github.ref || github.sha }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}
```

A job that publishes or deploys gets its own job-level group and is never cancelled mid-run.
