---
description: 'Writes a role that puts a relay password from Bitwarden on the server without leaking it into logs or diffs, reloads rather than restarts, and a runbook that injects the secret with bws run, previews with --check --diff, then proves a no-change second run.'
max_turns: 20
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Our server `vps1` (AlmaLinux 10.3, reachable as `vps1.tail0000.ts.net`, user `ops` with sudo) must send mail through our SMTP relay `smtp.relay.example:587`. The relay login is `relay-user`; its password is the Bitwarden Secrets Manager secret named `SMTP_RELAY_PASSWORD`. The `bws` CLI is installed on my laptop and `BWS_ACCESS_TOKEN` is set in my shell. Postfix is already installed and running on the server. This repository has no Ansible files yet.

Write an Ansible role `mail_relay` that sets the relay host, writes the SASL password map `/etc/postfix/sasl_passwd` (and its `postmap` database), and makes Postfix pick up the change. Put the tasks in `infra/ansible/roles/mail_relay/tasks/main.yml` and any handlers in `infra/ansible/roles/mail_relay/handlers/main.yml`. Also write `infra/ansible/RUNBOOK.md`: the exact commands I should run, in order, from a fresh clone of this repository until the change is live on `vps1`. I will run them myself.
