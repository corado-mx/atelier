# Run pull request code under pull_request only

Build and test pull request code with the `pull_request` event. Do not use `pull_request_target`,
`workflow_run` or `issue_comment` to run it.

## Why

- `pull_request` runs from forks and bots get a read-only token and no secrets.
- `pull_request_target`, `workflow_run` and `issue_comment` run the base branch's workflow with the
  base repository's token and secrets, yet outsiders can start them. Checking out the PR's head and
  running anything from it (an install script, a test command) hands them that token.
- "We never run PR code there" is not enough: a lockfile, a config file or a script the job reads
  is PR code.

When a fork PR needs a comment or a label, split the work: `pull_request` produces an artifact, and a
separate `workflow_run` job reads it as data, validates its shape and size, and never executes it.
The PR title check is its own workflow with the `edited` type, so editing a title re-runs only it.

## Wrong

```yaml
on:
  pull_request_target:
jobs:
  test:
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: ${{ github.event.pull_request.head.sha }}
      - run: npm ci && npm test
```

## Right

```yaml
on:
  pull_request: {}
jobs:
  test:
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - run: npm ci && npm test
```
