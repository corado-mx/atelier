# Keep secrets in an environment with required reviewers

A secret other than `GITHUB_TOKEN` lives in a deployment environment that has required reviewers.
Only the job that uses it names that environment, and that job stays in the calling workflow.

## Why

- "A job cannot access environment secrets until one of the required reviewers approves it." The
  approval happens outside the PR, so the PR cannot remove it.
- An `if:` is not a gate. In a `pull_request` workflow the file comes from the PR, so a branch in the
  same repository can delete the condition. A label check plus an environment is a gate; a label
  check alone is not.
- Repository secrets reach every job in every workflow.
- Environment secrets reach a reusable workflow only through `secrets: inherit`, which zizmor flags.

Limits: on Free, Pro and Team plans required reviewers exist only on public repositories. Turn off
self-review and admin bypass in the environment settings when the reviewer must be someone else.

## Wrong

```yaml
jobs:
  evals:
    if: github.event.label.name == 'run-evals'
    steps:
      - run: ./run-evals.sh
        env:
          API_KEY: ${{ secrets.API_KEY }}
```

## Right

```yaml
jobs:
  evals:
    if: github.event.label.name == 'run-evals' && github.event.pull_request.head.repo.full_name == github.repository
    environment: evals # required reviewer approves every run
    permissions:
      contents: read
    steps:
      - run: ./run-evals.sh
        env:
          API_KEY: ${{ secrets.API_KEY }}
```
