---
name: model-routing
description: Decide which AI model writes and which reviews each piece of corado-mx work (Claude Opus, Gemini Neon, Claude Fable), when to hand work to subagents, and which changes need an extra safety review. Use when planning, delegating, researching or reviewing any task in the atelier or platform repos.
---

# Model routing: who writes, who reviews

## Rules

1. **The model that writes a change never reviews it.** If Neon wrote it, Opus reviews it, and the other way round.
2. **Tests come from the model that didn't write the code** under test.
3. **Every handoff is self-contained:** the goal, the files to read, what's already ruled out, the limits of the task, and a check that proves it's done (usually a command that must pass).
4. **Never commit credentials.** Keys and tokens are handed to agents at the moment they're needed, never written to files in a repo.
5. This routing is a starting guess. Record each delegated task in the log at the bottom, and adjust the routing after about 10 entries.

## Who does what

| Work                                                                                                                          | Writes it                                           | Reviews it                                                  |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------- |
| Architecture, design documents, interfaces between components, release and infrastructure scripts, anything touching security | Claude Opus                                         | Gemini Neon                                                 |
| Small, well-defined pieces: one adapter, one use case, one screen                                                             | Gemini Neon (in Antigravity)                        | Claude Opus                                                 |
| Exploring a user interface, visual iteration                                                                                  | Gemini Neon (it can drive a browser)                | Claude Opus, plus automated visual and accessibility checks |
| Research and fact-checking before something goes into a design                                                                | Claude Fable, one subagent per independent question | Claude Opus combines the results                            |
| Broad searches across a codebase                                                                                              | a search subagent, or Neon for very large inputs    | nobody (it only reports what it found)                      |
| UI test code (page and component models, specs)                                                                               | whichever model didn't write the feature            | the automated checks in CI                                  |

## Always get an extra review from Claude Fable

- Before a design decision is recorded as final, to check claims, limits and versions.
- Security changes: secrets, sign-in, firewall rules, network access rules, infrastructure code that can delete things.
- Changes to the release process or to branch protection.
- Anything that can't be undone or that becomes public: creating repositories, DNS changes, opening something to the internet.
- At the end of each build step, as a final adversarial review.

## Subagents

- Use a subagent for reading-heavy exploration, independent research, or a review that shouldn't be influenced by earlier conclusions. Give it the code, not your opinion of the code.
- Hand implementation pieces and second-opinion reviews to a different model.
- Run several subagents at once only when their questions are independent or they touch different files. Otherwise do the work in sequence.
- Don't delegate a check you can do in a few steps yourself, and don't redo work you've delegated.

## Flow for a feature

1. Opus writes a short design note and the interfaces it needs, and the owner approves it.
2. The work is split into small pieces, each with a check that proves it's done.
3. Neon builds the pieces, and Opus writes their tests (or the other way round).
4. A different model reviews adversarially. Fix, get CI green, then squash-merge.

## Log

| Date | Task | Wrote it | Reviewed it | Result, or rework needed |
| ---- | ---- | -------- | ----------- | ------------------------ |
