---
name: ui-review
description: "Reviews the UI part of a change (React components, routes, styles) against the Web Interface Guidelines and the kit's UI rules, with a read-only reviewer that is not the writer's model, settled decisions skipped, and an evidence gate: every finding cites a changed `path:line`, quotes that line and names its rule. Prints a verdict and a findings table that a script checks. Use when asked to review UI code, a frontend pull request, a component or a screen before merge. Not for writing or fixing the UI, reviewing non-UI code (use pr-review), or design critique from screenshots."
argument-hint: '<PR number, branch, base commit or files>'
# profiles: app-ts
---

# UI review

A UI review a person can act on: each finding names the changed line, quotes it, says which rule it
breaks and how to fix it, and nothing settled or untouched is raised. Where the host has subagents,
the read-only `ui-reviewer` agent does the reading; elsewhere this skill does it in the session,
with the same steps.

## Steps

### 1. Scope

- A PR or branch: pin the base (the merge base with the target branch) and the head commit. The
  review covers only lines the change adds or edits in `.tsx`, `.jsx`, `.css` and story files.
- Files a user names: review those files whole and say so in the header.
- Code pasted into the chat: review it as given, with its line numbers.

### 2. Models

Record the writer's model (the PR body's `Writer:` line, else the commits' `Co-Authored-By:`
lines). The reviewer is the `reviewer` role from `model-routing`. When both are the same model, say
so in the header and ask for another reviewer before posting anything.

### 3. Machine checks first

From the app folder, run what the project has, and turn every failure on a changed line into a
finding with its rule code: `pnpm lint`, the checker of `accessible-components`, of `fast-ui` and of
`component-states`. Do not argue with a checker in prose; a false positive gets the checker's own
waiver comment and a note.

### 4. Settled decisions

Read `docs/ui-decisions.md` when it exists. An item listed there is never a finding, even when a
guideline disagrees. A new disagreement with a settled item goes under "Declined to judge".

### 5. Review

Read every changed UI file in full, then judge only the changed lines against:

1. [web-interface-guidelines.md](references/web-interface-guidelines.md): Vercel's guidelines
   (MIT), pinned, house style removed.
2. [kit-rules.md](references/kit-rules.md): the kit's UI rules, one line each, with the skill that
   owns each rule.
3. Three questions: does it rebuild a control the project's `components/ui/` already has; does it
   style with one-off classes or global CSS what belongs in the owning component or a variant; does
   it add a mode to a shared component instead of composing parts (`react-composition`)?

If the diff does not make a violation obvious, there is no finding. Do not report class order,
taste, or code the change did not touch.

### 6. Dispatch

Where the host has the `ui-reviewer` agent, start it in a fresh context with: the scope, the paths
of the changed files and of the diff, the decisions file, the checker output, and this skill's
folder. Name the reviewer model on the dispatch. Give it the code, never your opinion of it. Where
the host has no subagents, do steps 5 and 7 yourself and write "Reviewed in session" in the header.

### 7. Evidence gate

Keep a finding only when it has all four:

- `path:line` of an added or changed line (for pasted code, the line number as given);
- a quote copied from that line, at least 8 characters, in backticks;
- the rule: a guideline group (`Forms`, `Focus states`…) or the owning kit skill;
- a fix in one line.

Severity: `blocker` when a user cannot finish a task (keyboard or screen reader cannot reach or
operate it, input is lost, it breaks in a browser the app supports); `should` for the other rules;
`nit` for small polish. `request-changes` needs at least one blocker.

### 8. Print

Print the review; post it only when asked, then with `leaving-pr-comments`.

```md
UI review of <PR, branch or files> at <head sha, 12 characters>, base <base sha, 12 characters>
Writer: <model id> · Reviewer: <model id>
Verdict: <approve | request-changes | comment>. <n> blocker, <n> should, <n> nit.

| ID  | Severity | Where            | Quote                                 | Rule                            | Fix                  |
| --- | -------- | ---------------- | ------------------------------------- | ------------------------------- | -------------------- |
| F1  | blocker  | `src/nav.tsx:14` | `<span onClick={() => go('/inbox')}>` | Accessibility: no click on span | `<Link to="/inbox">` |

Checked: <machine checks run, files read>
Declined to judge: <settled items, untouched code, what needs a browser or a screen reader>
```

With no findings, the verdict is `approve` and the table is replaced by "No findings".

## Check

Save the printed review to a file, then from the repository root:

```sh
node <this-skill-folder>/scripts/check-ui-review.mjs <review.md> --root . [--diff <change.patch>] --json
```

It exits 1 and names the problem when the verdict line is missing or does not match the
severities, a row lacks an id, severity, `path:line`, quote, rule or fix, a cited file or line does
not exist, a quote is not on its line (one line of slack either way), or, with `--diff`, a cited
line is not one the change added. Fix the review until it exits 0.

It does not check whether a finding is right, whether a rule applies, or whether a settled item
was raised: the reviewer's judgement and the verification pass of `pr-review` cover those.
