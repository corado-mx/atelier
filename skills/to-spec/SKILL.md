---
name: to-spec
description: Writes a product spec (problem, solution, user stories, decisions, testing, out of scope, done when) from what the conversation already settled, without interviewing, and publishes it to Linear as one issue through linear-workflow. Use whenever the user asks to turn a discussion, decision or agreed feature into a spec, PRD, feature brief or write-up for the team. Not for test spec files, API or OpenAPI specs, or design pages.
argument-hint: 'Which Linear team gets the spec?'
---

# To spec

Turn what the conversation already settled into a spec someone can build from, then publish it.
Do not interview the user: write down what you know, and mark what is still open. The one exception
is step 2.

## Steps

1. **Read the code first,** if you have not. Use the project's own words for things (its glossary,
   type and module names) and respect its recorded decisions in the area you touch.
2. **Find the test seams.** Name the highest place where the feature can be tested from the outside.
   Prefer seams that exist; propose a new one only when none fits, as high as possible. Fewer is
   better; one is ideal. Ask one short question only when the seams are unclear and the user has
   not said not to ask; otherwise state them in the spec.
3. **Write the spec** with the template below, at the path the user names, relative to the current
   folder. Only when they named none, use the system temp folder, as `spec-<short-slug>.md`. It
   follows the `linear-workflow` ticket rules, so it reads well to someone who never saw this
   conversation. Every file path and code name from the conversation goes in Agent notes. An issue
   the spec replaces or depends on becomes a relation in the publishing plan, never an id in the
   text.
4. **Publish it** as one issue through the `linear-workflow` skill: look up the team's statuses and
   labels, search for an existing spec, then create it in Backlog. If the user named no team, ask.
   If Linear is not connected, stop after the check and give the user the file path.

## Template

```markdown
<The problem and the outcome, in 1 to 3 sentences, from the user's side.>

## Problem

<What the user faces today, in their words.>

## Solution

<What changes for the user.>

## User stories

1. As a <actor>, I want <feature>, so that <benefit>.
2. <Cover every actor and path: the happy path, errors, empty states, permissions.>

## Decisions

- <Modules built or changed, their interfaces, schema and API changes, and why. Module names, not
  file paths.>

## Testing

- <The seams from step 2, what a good test checks there (behaviour, not internals), and similar
  tests that already exist.>

## Out of scope

- <What this spec does not cover.>

## Open questions

- <What the conversation did not settle. Write "none" if nothing is open.>

## Done when

- [ ] Every user story above works end to end.
- [ ] <The tests named under Testing pass.>

+++ Agent notes

<Pointers for the agent who builds it: where the seams live, commands, and any prototype snippet
that states a decision more precisely than prose (a state machine, a schema, a type), trimmed to the
decision.>

+++
```

## Rules

- No file paths or code in the part people read; they go stale. Put them in Agent notes.
- No ticket ids, section numbers, decision codes, "as discussed" or "per the design" in the text.
  Link related issues as relations.
- User stories are numbered and many. A missing story is a missing feature.
- Write each decision as a fact ("Invoices are stored per month"), not as a discussion.

## Check

Run the `linear-workflow` check on the spec file with `--ticket <spec.md> --json`, then on the plan
that publishes it. Both must pass before anything is sent. After publishing, read the issue back and
confirm it is in Backlog with the full text.
