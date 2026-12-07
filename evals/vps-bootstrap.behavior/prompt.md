---
description: 'Writes a bootstrap runbook that proves key-only SSH over the tailnet name before the first step that closes public SSH, keeps the Tailscale auth key out of OpenTofu and user-data, checks the host key, and names the provider recovery path.'
max_turns: 16
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

We just ordered a Hostinger VPS (KVM 2, AlmaLinux 10.3 template) for our platform. Nothing is set up yet. We manage it from this repository: OpenTofu with the Hostinger provider for provisioning, Ansible for configuration. Our Tailscale auth key and the Hostinger API token are stored in Bitwarden Secrets Manager as `TS_AUTH_KEY` and `HOSTINGER_API_TOKEN`, and the `bws` CLI is set up on my laptop. When we are done, admin SSH must work only over Tailscale; our tailnet is `tail0000.ts.net` and the server should be called `vps1`.

Write `infra/BOOTSTRAP.md`: the ordered runbook from the fresh VPS to a hardened host on our tailnet, with the exact commands for each step.
