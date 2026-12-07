---
description: 'Must not load podman-quadlet: writing a Containerfile is an image build, not a service unit.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Write a Containerfile for our Node 26 API: a multi-stage build, `pnpm install --frozen-lockfile`, a non-root user and a small final image. CI builds it with `podman build` and pushes it to GHCR.
