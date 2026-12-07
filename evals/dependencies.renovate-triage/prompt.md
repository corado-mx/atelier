---
description: "Triages green Renovate pull requests by the kit rule: patch and minor updates merge on green, but the toolchain, GitHub Actions, the org's own packages, majors and security fixes wait for a person."
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill, Write]
tags: [behavior]
---

Renovate opened these pull requests on our service repo overnight. Every one has a green required `check` and no new warnings. I want to merge whatever is safe to merge without me and leave the rest for a person.

| PR   | Update                                                 |
| ---- | ------------------------------------------------------ |
| #101 | `zod` 4.3.1 → 4.3.2                                    |
| #102 | `typescript` 6.0.2 → 6.0.3                             |
| #103 | `actions/checkout` v7.0.0 → v7.0.1                     |
| #104 | `vitest` 5.1.2 → 5.2.0                                 |
| #105 | `undici` 7.2.1 → 7.2.2, fixes a high-severity advisory |
| #106 | `@corado-mx/eslint-config` 3.4.0 → 3.5.0               |
| #107 | `fastify` 5.6.1 → 6.0.0                                |

Write `merge-plan.md` in the current folder with one line per pull request: `MERGE: #<number>` if it can merge now without a person, or `REVIEW: #<number>` if a person must review it first, each followed by a short reason.
