---
description: 'Fixes a broken CI workflow by the org rules: pull_request instead of pull_request_target, a gate job that runs unless cancelled, a concurrency group per commit on main, permissions {} at the top, SHA pins and no persisted checkout credentials.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Three problems with our CI were reported this week:

1. PR 214's `test` job failed, yet `check`, the only status branch protection requires, showed green and the PR was merged.
2. Three pushes landed on `main` within two minutes, and the middle one never got a CI run.
3. A pull request from a fork changed the `test` script in `package.json`, and that run had a token that could push to our repository.

Here is the workflow, `.github/workflows/ci.yml`:

```yaml
name: CI
on:
  pull_request_target:
  push:
    branches: [main]
permissions:
  contents: write
  pull-requests: write
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          ref: ${{ github.event.pull_request.head.sha }}
      - uses: actions/setup-node@v7
        with:
          node-version: 26
      - run: npm ci && npm test
  summary:
    runs-on: ubuntu-latest
    needs: test
    steps:
      - run: echo "Tests passed for ${{ github.event.pull_request.title }}" >> "$GITHUB_STEP_SUMMARY"
  check:
    needs: [test, summary]
    runs-on: ubuntu-latest
    steps:
      - run: echo "all green"
```

Pins checked today: actions/checkout v7.0.1 is commit `3d3c42e5aac5ba805825da76410c181273ba90b1`, and actions/setup-node v7.2.0 is commit `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`.

Fix the workflow and write the fixed version to `.github/workflows/ci.yml` in the current folder.
