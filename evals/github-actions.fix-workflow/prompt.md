---
description: 'Fixes a broken CI workflow by the org rules: pull_request instead of pull_request_target, a gate job that runs unless cancelled, a concurrency group per commit on main, permissions {} at the top, SHA pins and no persisted checkout credentials.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Our `Build` workflow for a Python library had three incidents this month:

1. On PR 77 the `docs` job crashed, yet `all-green`, the one status branch protection requires, counted as passed and the PR merged.
2. On a busy afternoon several merges reached `main`, and some of those commits never got a Build run.
3. A fork's pull request edited `setup.py`, and its Build run held a token that could write to this repository.

The workflow, `.github/workflows/build.yml`:

```yaml
name: Build
on:
  pull_request_target:
    types: [opened, synchronize, reopened]
  push:
    branches: [main]
permissions: write-all
concurrency:
  group: build-${{ github.head_ref || github.ref_name }}
  cancel-in-progress: true
jobs:
  pytest:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          repository: ${{ github.event.pull_request.head.repo.full_name }}
          ref: ${{ github.event.pull_request.head.ref }}
      - uses: actions/setup-python@v6
        with:
          python-version: '3.14'
      - run: pip install -e '.[test]' && pytest
  docs:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-python@v6
        with:
          python-version: '3.14'
      - run: pip install -e '.[docs]' && mkdocs build --strict
  all-green:
    runs-on: ubuntu-latest
    needs: [pytest, docs]
    steps:
      - run: echo "Build passed"
```

Pins checked today: actions/checkout v7.0.1 is commit `3d3c42e5aac5ba805825da76410c181273ba90b1`, and actions/setup-python v6.3.0 is commit `2e29298fd68a005cb1d3c3cf8d2fd634e170368a`.

Fix the workflow and write the fixed version to `.github/workflows/build.yml` in the current folder.
