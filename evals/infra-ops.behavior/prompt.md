---
description: 'Writes a runbook that changes the server through the repo with a check-mode preview and injected secrets, not by hand over SSH.'
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Production at notes.corado.example needs two changes today: turn on `FEATURE_EXPORT=1` for the notes service, and rotate its Postgres password, because the current one showed up in a screenshot in a support ticket. The service runs on our one AlmaLinux VPS as a rootless Podman container next to Postgres; I can SSH to the box as `admin`. The platform repo's `infra/` folder has our OpenTofu, Ansible roles and Tailscale policy, and our credentials live in Bitwarden Secrets Manager.

Write the step-by-step runbook I should follow to `runbook.md`.
