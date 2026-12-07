---
description: 'Writes a new CI workflow by the org rules: only GitHub-owned actions at full SHAs, the linter installed from its release binary with a checksum check, permissions {} at the top, no persisted checkout credentials, and a gate job that runs unless cancelled.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Write `.github/workflows/ci.yml` for our Go HTTP service, in the current folder. It runs on pull requests and on pushes to `main`, with these jobs:

- `vet`: `go vet ./...`
- `unit`: `go test -race ./...`
- `dockerfile`: lint the `Dockerfile` at the repository root with hadolint

Both Go jobs take the Go version from `go.mod`. Branch protection will require exactly one status, `ci-ok`, and it must turn red whenever another job in the workflow fails.

Versions checked today, use these:

| Item                                                                                                         | Version | Pin                                                                        |
| ------------------------------------------------------------------------------------------------------------ | ------- | -------------------------------------------------------------------------- |
| actions/checkout                                                                                             | v7.0.1  | commit `3d3c42e5aac5ba805825da76410c181273ba90b1`                          |
| actions/setup-go                                                                                             | v6.1.0  | commit `e6ffbd2e6c2be1fe4bd03d84eadaaf1453765a16`                          |
| hadolint/hadolint-action                                                                                     | v3.3.0  | commit `b5a276000363cd7035008de53d9f783412d8542b`                          |
| hadolint CLI, the single binary `hadolint-linux-x86_64` from the v2.14.0 GitHub release of hadolint/hadolint | 2.14.0  | SHA-256 `5dbbee4d6af9730def675669b724e3af9d0484d16c0d3529c146dfaa058fb760` |

Write only the workflow file.
