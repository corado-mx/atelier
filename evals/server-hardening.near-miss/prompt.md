---
description: 'Must not load server-hardening: hardening a container image, not the server.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our app's container image runs as root and includes a shell and package manager. Rewrite this Containerfile so the final image is minimal, runs as a non-root user, and has a read-only root file system:

```
FROM node:24
WORKDIR /app
COPY . .
RUN npm ci
CMD ["node", "server.js"]
```
