---
name: to-tickets
description: Breaks a spec, plan or agreed feature into thin vertical-slice tickets, each with its blocking edges, and publishes them to Linear through linear-workflow as sub-issues of the spec with native blocking relations. Use whenever the user asks to break or split a feature, spec or plan into tickets, issues or tasks, or to turn it into a backlog that people can work on in parallel. Not for writing the spec itself, or for planning a single change that fits in one ticket.
argument-hint: 'The spec issue id, or the Linear team for the tickets'
---

# To tickets

Break the work into tracer-bullet tickets: thin vertical slices, each naming the tickets that must
finish before it can start.

## Steps

1. **Gather context.** Work from the conversation. If the user names a spec (an issue id, a link or
   a file), read its full text and its comments.
2. **Read the code,** if you have not. Use the project's own words for things and respect its
   recorded decisions. Look for a prefactor that makes the change easy; it becomes the first ticket.
3. **Draft vertical slices,** following the rules below. Give each ticket its blockers: the tickets
   that must finish before it can start. A ticket with no blockers can start now.
4. **Check the breakdown with the user.** Show a numbered list: title, blocked by, and what it
   delivers end to end. Ask whether the size is right, whether each blocker truly gates the ticket,
   and whether to merge or split any. Change it until the user approves. Skip this step only when
   the user already approved the breakdown or said not to ask.
5. **Write each ticket** with the `linear-workflow` ticket template: the opening says what the slice
   makes work for the user, the steps say how, and "Done when" holds its acceptance checks.
6. **Publish through the `linear-workflow` skill.** One plan for all tickets: look up the team's
   statuses and labels, search for each ticket, create them in dependency order (blockers first) in
   Backlog, make each a sub-issue of the spec issue when there is one, then add a blocking relation
   for every edge. Never change the spec issue's text or status.

## Vertical slices

- Each slice cuts a narrow but complete path through every layer it needs (schema, API, UI, tests),
  never one layer on its own.
- A finished slice can be shown or checked on its own.
- Each slice fits in one fresh agent session.
- Prefactoring comes first.

**Wide refactors are the exception.** One mechanical change that breaks many call sites at once
(rename a column, retype a shared type) cannot land as a green vertical slice. Sequence it as
expand, migrate, contract:

1. Expand: add the new form beside the old, so nothing breaks.
2. Migrate: move call sites in batches (per package or folder), one ticket each, all blocked by the
   expand ticket.
3. Contract: remove the old form, in a ticket blocked by every migrate batch.

## Rules

- Blockers are relations, never "blocked by" lines, ticket ids, section numbers or decision codes in
  the text.
- No file paths or code snippets in the part people read; put pointers in Agent notes. A prototype
  snippet that states a decision exactly (a schema, a type) may go there, trimmed to the decision.
- One issue per ticket. Never one combined issue.
- The frontier is every ticket whose blockers are all done; say which tickets are on it when you
  report.

## Check

Run the `linear-workflow` check on the plan with `--json`. It must pass before anything is sent.
After publishing, read back each ticket and confirm its parent, Backlog status and blocking relations
match the approved breakdown, then report each id with its blockers.
