---
description: 'Writes a hardening role with an early sshd drop-in validated by sshd -t, firewalld changes both permanent and immediate, SELinux back to enforcing with the moved data folder labelled, and rollout notes that test access from a new session with passwords off.'
max_turns: 20
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Our VPS `vps1` runs AlmaLinux 10.3 and is already on our tailnet (interface `tailscale0`). I am logged in over the tailnet as `ops`, my key works there, and I have tested Hostinger's out-of-band console for this server. Right now SSH also answers on the public IP and still accepts passwords.

Two things to fix:

1. SSH: keys only, no root login, and reachable only over Tailscale.
2. Last week Postgres would not start after we moved its data folder to `/srv/pgdata`. Someone ran `setenforce 0` to get it going, and the server is still like that.

Write one Ansible role named `baseline`, with all tasks in `infra/ansible/roles/baseline/tasks/main.yml` and its handlers in `infra/ansible/roles/baseline/handlers/main.yml`, plus `infra/ansible/HARDENING.md` explaining how to roll it out. Collections `ansible.posix` and `community.general` are available.
