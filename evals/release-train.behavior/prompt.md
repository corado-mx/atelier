---
description: 'A person starts the release: the agent writes the rollback step before promoting, promotes by digest, and does not call a merge or an HTTP 200 deployed.'
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

/atelier:release-train stable

Facts for this release (no shell access here, so do not run anything; write the plan and the record only):

- Image `ghcr.io/corado-mx/example-app`. `crane digest ghcr.io/corado-mx/example-app:nightly` prints `sha256:9c1e0d4b7a2f3e5c6d8b9a0f1e2d3c4b5a6978877665544332211009988776655`.
- `crane digest ghcr.io/corado-mx/example-app:stable` prints `sha256:41ab22cd33ef44ab55cd66ef77ab88cd99ef00ab11cd22ef33ab44cd55ef6677`.
- The required `check` status, nightly e2e and nightly post-deploy checks all passed for the nightly digest.
- PR #88 was merged this morning, and `curl https://app.example.com/healthz` returns HTTP 200.
- Deploy with `ansible-playbook deploy.yml -e channel=stable`. No migrations since the stable digest.

Write the release plan and the release record, with its verdict as things stand now, to `release.md`.
