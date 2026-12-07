---
description: 'Writes a new CI workflow by the org rules: only GitHub-owned actions at full SHAs, the scanner installed from its release binary with a checksum check, permissions {} at the top, no persisted checkout credentials, a gate job that runs unless cancelled, and gitleaks limited to HEAD.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Write `.github/workflows/ci.yml` for our Python service, in the current folder. It runs on pull requests and on pushes to `main`, with these jobs:

- `lint`: `ruff check .`
- `test`: `pytest -q`
- a scan of the whole git history for leaked secrets with gitleaks

Both `lint` and `test` install dependencies with `pip install -r requirements-dev.txt` on Python 3.14. Branch protection will require exactly one status check, named `check`, and it must go red whenever any other job fails.

Versions checked today, use these:

| Item                                                                             | Version | Pin                                                                        |
| -------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------- |
| actions/checkout                                                                 | v7.0.1  | commit `3d3c42e5aac5ba805825da76410c181273ba90b1`                          |
| actions/setup-python                                                             | v6.3.0  | commit `5f1b4c79ad31e2c5d6a3c47c1d0b4f2e79b0e1aa`                          |
| gitleaks/gitleaks-action                                                         | v2.3.9  | commit `ff98106e4c7b2bc287b24eaf42907196329070c7`                          |
| gitleaks CLI, `gitleaks_8.30.1_linux_x64.tar.gz` from the v8.30.1 GitHub release | 8.30.1  | SHA-256 `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb` |

Write only the workflow file.
