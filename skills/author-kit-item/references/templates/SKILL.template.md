---
name: skill-name
description: Does one job, in the third person, and says when to use it. Use when a user asks for this job or when this situation comes up. Not for the nearest task that sounds similar.
---

# Skill title

One or two sentences: what this skill is for and the outcome it produces.

## Steps

1. Read the facts from the project first (a `--json` command, the installed docs).
2. Do the work in small steps, each one checkable.
3. Name actions, not tools: "read the file", "run the tests".

## Rules

- One line per rule. Move a rule that needs a wrong and a right example to `references/<topic>.md`.

## Check

Run `node scripts/<tool>.mjs --json` (or a project command). Exit code 0 means done; anything else
means fix and run it again.
