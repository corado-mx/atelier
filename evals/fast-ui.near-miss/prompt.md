---
description: 'Must not load fast-ui: the server side of an event stream, in Go, with no React or query cache involved.'
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
tags: [trigger]
---

Our Go service needs an HTTP endpoint that streams build log lines to the browser as server-sent events. Each log line comes from a `chan string`. Show me the handler with `net/http`: the headers it must set, how to flush each line, and how to stop when the client disconnects.
