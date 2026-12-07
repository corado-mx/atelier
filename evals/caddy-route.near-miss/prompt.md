---
description: 'Must not load caddy-route: an nginx reverse proxy, another web server.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Write an nginx server block that reverse proxies `app.example.com` to a Node.js app on 127.0.0.1:3000, redirects HTTP to HTTPS, and uses certificates from certbot in the usual Let's Encrypt paths.
