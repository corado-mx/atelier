# Handoff: short title of the work

Written: YYYY-MM-DD HH:MM (time zone). Every claim below was true then and may have moved on: re-check
branches, pull requests, tickets and test results before acting on them.

Repository: owner/name. Branch: name. Base commit: full SHA.

## Goal

The outcome in one or two sentences, and why it matters.

## State

- Done: what is finished. Verified by: the command run, or "read the code", or "not verified".
- In progress: what is half done, and where it stands.

## Read first

- Specs, tickets, design pages, commits and files, as links or paths. Do not copy their content.

## Ruled out

- What was tried or rejected, and why.

## Limits

- What must not change.
- What is out of scope for the next session.

## Done when

- [ ] A command that must pass, or a result someone else can observe.

## Next step

The single next action.

## Suggested skills

- Skill names the next agent should load, such as `model-routing`.

<!--
Durable briefs (picked up days later): describe behaviour, interfaces, types and config shapes instead
of file paths and line numbers, which go stale.

Wrong: "Fix the bug in the handler around line 150."
Right: "`resolveRole()` should return `model-unavailable` when the role's model is not in the available
list. Acceptance: the unit test for that case passes."
-->
