---
name: model-routing
description: Route personal-platform work between Claude Opus 5.5 (high) and Gemini 4 Neon (high, via Antigravity), and decide when to use subagents. Use when planning, delegating, or reviewing any task in the platform / app-* / skills repos.
---

# Model routing: who drives, who reviews

## Invariants
1. **The implementer and the reviewer are different models.** If Neon wrote it, Opus reviews, and the other way round.
2. **Tests are written by the model that did NOT write the code** under test.
3. **One lane per account.** Spread long-running lanes across Claude accounts and the Antigravity account. Never commit credentials.
4. **Every brief is self-contained:** the goal, the files to read, what's already ruled out, scope limits, and an acceptance check (a command that must pass).
5. The routing below is a **hypothesis**. Log each delegated task in `## Outcome log` and re-route after about 10 entries.

## Routing table
| Work | Driver | Reviewer |
|---|---|---|
| Architecture, design docs, ports/contracts, release + infra scripts, auth/security code | Opus 5.5 high (Claude Code) | Neon high |
| Well-specified slices: one adapter, one use case, one screen | Neon high (Antigravity), parallel worktrees | Opus 5.5 high |
| UI/UX exploration, visual iteration, design-system screens | Neon high (Antigravity browser loop) | Opus + Playwright visual/a11y gates |
| Investigation, deep research, fact-checking claims before they land in a design | Fable 5.2 (`claude-fable-5-2`, Claude subscription; run `claude update` if it's missing from the catalog) subagent, a fleet of them for independent questions | Opus (integrates) |
| Broad research / codebase sweeps | Claude `Explore` / general-purpose subagent, or Neon for very large context | none (summarized) |
| POM/COM + specs + probe tests | the model that didn't write the feature | CI gates |

## Critical points: always get Fable 5.2 high
- A design decision before it becomes an ADR (fact-check claims, limits, versions).
- Security-sensitive changes: secrets, auth, firewall, Tailscale ACLs, IaC that can destroy resources.
- Changes to the release gate or branch protection.
- Anything irreversible or visible outside this machine (repo creation, DNS, public exposure).
- The final adversarial review at the end of each build step.

## Subagents
- **Claude-native subagent** (`Agent`): read-heavy exploration, parallel independent research, isolated review with no anchoring (pass code, not conclusions).
- **Cross-provider delegate** (`delegate_task` → `antigravity` / `gemini-4-neon`, `thought_level: high`): implementation slices and second-opinion reviews.
- **Fleet:** fan out several subagents only for *independent* questions or disjoint file sets (e.g. one per skill to research). Opus orchestrates and integrates.
- Don't delegate a check that takes fewer than 5 tool calls. Don't run the same work yourself after delegating it.
- Parallel slices only when they touch disjoint files. Otherwise stack them.

## Flow per feature
1. Opus: design note / contract (ports, OpenAPI, manifest delta) → you approve.
2. Split into slices with acceptance commands.
3. Neon implements slices in parallel worktrees, and Opus writes tests for them (or the reverse).
4. Cross-model adversarial review → fix → CI green → merge.

## Outcome log
| Date | Task | Driver | Reviewer | Result / rework needed |
|---|---|---|---|---|
