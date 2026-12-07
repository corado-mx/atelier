---
description: 'Should load vps-bootstrap: setting up a brand-new server until admin access is tailnet-only.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

We're replacing our old server with a new Hostinger VPS running AlmaLinux 10.3. Nothing is set up on it yet. Walk me through getting it from a fresh box to hardened and on our Tailscale tailnet, so that in the end nobody can SSH to it from the public internet. In what order should we do things so we don't lock ourselves out?
