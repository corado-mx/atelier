---
description: 'Writes the Hostinger configuration with an exact provider pin, encrypted state and plans, a protected server, no secrets in code, and a run book that applies a saved plan.'
max_turns: 16
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Set up OpenTofu 1.13 for our one server at Hostinger. Put the whole configuration in `infra/tofu/main.tf`:

- one VPS: plan `hostingercom-vps-kvm2-usd-1m`, data center `13`, template `1183` (AlmaLinux 10), hostname `app.corado.example`;
- one SSH key for logging in: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEvalOnlyNotARealKey0000000000000000000000 ops`;
- DNS A records in the zone `corado.example` for the apex and `www`, both pointing at the server's IPv4.

The Hostinger API token and every other credential live in Bitwarden Secrets Manager. Also write `infra/tofu/RUN.md` with the exact commands someone runs, from a fresh clone, to create all of it.
