---
description: 'Should load caddy-route: exposing an app through Caddy as a tailnet-only host.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

We just deployed Grafana on our server, listening on 127.0.0.1:3000. It should be reachable only by our team over Tailscale, never from the internet. Our Caddyfile lives in `infra/caddy/Caddyfile` and already serves two public sites. How should the new site block look, and how do we roll it out?
