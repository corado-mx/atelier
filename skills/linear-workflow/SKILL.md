---
name: linear-workflow
description: Reads and writes Linear issues safely. Looks up a team's statuses and labels before setting them, searches before creating, records blockers as relations, puts new tickets in Backlog, sizes each ticket to one checkable outcome, posts one short linked update per milestone, flags decisions waiting on a person with the needs-review label and a clear ask, and writes every ticket for a reader who never saw the conversation, checked by a script before anything is sent. Use when creating, updating, commenting on, linking or moving Linear issues, or when another skill says to publish to the issue tracker and the tracker is Linear. Not for general questions about Linear as a product or for other trackers.
---

# Linear workflow

How an agent works with Linear. Every write is planned in a file, checked by a script, then sent.
Reading needs no plan.

## Steps

1. **Confirm the workspace and team.** Look up which Linear workspace is connected and name it to
   the user; a session can be signed in to the wrong one. Use the team the user named. If none, look
   up the teams and ask which one.
2. **Look up before you write.** Look up the team's statuses and its labels. Use names exactly as
   the lists give them. See [references/look-up-before-write.md](references/look-up-before-write.md).
3. **Search first.** For each issue you would create, search the team's issues, open and closed, by
   the words a person would use for it. If one covers the work, update it or comment on it instead.
   If you cannot tell, ask the user.
4. **Write the tickets.** Fill [references/ticket-template.md](references/ticket-template.md) for
   each new issue, following the rules below. If the `deslop` skill is installed, run it on the text.
5. **Write the plan.** List every lookup and write in the order you will run it, in the format in
   [references/plan-format.md](references/plan-format.md). If the user named a file, write the plan
   at that path, relative to the current folder. Only when they named none, use the system temp
   folder, as `linear-plan-<short-slug>.json`, never the repository. Put ticket text in
   `description` or in a file next to the plan.
6. **Check the plan.** Run the check in the last section. Fix the plan until it passes.
7. **Confirm.** Show the workspace and the plan as a short list (title, status, labels, parent,
   blockers) and wait for the user's yes, even when they asked for the tickets. Never write without
   it. If Linear is not connected, or the user asked for a dry run, stop here and give the user the
   plan's path.
8. **Send it.** Run the operations in order. Create blockers before the tickets they block. Note
   the id Linear returns for each `ref` and use it in later relations and parents.
9. **Read it back.** Read each issue you created or changed and confirm the status, labels, parent
   and relations match the plan. Report each issue's id and link.

## Rules for tickets

| Rule                                                                                                                                              | Why                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| One ticket is one outcome a person can check, usually one pull request or a short stack; steps go in its checklist, never in tickets of their own | Five step tickets hide where the real work stands            |
| No ticket per file, per step or per review round                                                                                                  | Each closes with nothing a person can try                    |
| A ticket that waits on a person's decision says so in its title or first line                                                                     | The reader sees at once that it is theirs to unblock         |
| Open with what changes and why, in 1 to 3 sentences                                                                                               | The reader decides from the first lines whether it is theirs |
| Numbered steps, each one action                                                                                                                   | A reader can start without asking a question                 |
| A `## Done when` checklist: one `- [ ]` line per check someone else can run                                                                       | "It works" cannot be checked                                 |
| Plain English, short sentences, terms spelled out                                                                                                 | The reader was not in the conversation                       |
| No ticket ids, section numbers (§3, section 4.2), decision codes (D7), "per the design", "as discussed" or "see above" in the text                | They point at context the reader does not have               |
| Blockers are blocking relations; a parent is the parent field                                                                                     | Relations show in Linear's views and update when work moves  |
| File paths, commands, logs and code pointers go in a collapsed `+++ Agent notes` block at the end                                                 | People read the top; agents open the notes                   |
| New tickets start in Backlog, unless the user asked for another status                                                                            | The team triages before work is scheduled                    |
| No secrets, tokens or personal data                                                                                                               | Tickets are shared widely and kept forever                   |

[references/write-for-a-stranger.md](references/write-for-a-stranger.md) shows a wrong and a right
ticket; [references/one-outcome-per-ticket.md](references/one-outcome-per-ticket.md) shows step
tickets folded into one.

## Keep tickets current

People check progress in Linear first, so each milestone shows there. At each one, move the status
to the team's name for it (looked up, never guessed) and post **one** comment of two or three lines:
what changed, the link, what is next.

| Milestone            | Status                               | Comment links              |
| -------------------- | ------------------------------------ | -------------------------- |
| Work starts          | started (such as In Progress)        | the branch or first commit |
| Pull request opens   | review (such as In Review)           | the pull request           |
| Review verdict lands | back to started if changes are asked | the review                 |
| Work merges          | done (such as Done)                  | the merged pull request    |
| Work gets blocked    | unchanged; add a blocking relation   | the blocker                |

No comments between milestones, no summaries of every commit, never a copy of the description.
See [references/milestone-updates.md](references/milestone-updates.md).

## Waiting on a person

- **A decision or approval:** count the team's open `needs-review` issues first; the team keeps at
  most five, so at five, tell the user instead. Otherwise add the label and comment with the exact
  question, the options and your recommendation. Once the person answers, remove the label and
  record the answer in a plain comment; if the status moves too, post the milestone update instead.
- **Work only a person can do** (clicking through a console, signing in, paying): the `human`
  label, with the exact steps in the ticket.

Look both labels up first, like any label. See [references/needs-review.md](references/needs-review.md).

## Other operations

| Task                      | How                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| Move an issue             | Look up the team's statuses, then set one from the list                                         |
| Add or remove a label     | Look up the team's labels, then add or remove that one label; never replace the whole label set |
| Comment                   | Plain text for people; mentions notify, so mention someone only when asked                      |
| Mark a blocker            | Add a blocking relation between the two issues; never write "blocked by" in the description     |
| Split work under a parent | Create each piece as a sub-issue of the parent; leave the parent's text and status alone        |
| Claim an issue            | Assign it to the user who asked; that is the first write of the session                         |
| Publish (another skill)   | Create one issue per item, through these steps                                                  |
| Review only               | Read issues and comments; never write                                                           |

## Check

Run this skill's script by its full path from the folder that holds the plan:

```sh
node <this-skill-folder>/scripts/check-plan.mjs <plan.json> --json
```

It fails when a write comes before the workspace was confirmed, a status or label is set before the
team's list was looked up, an issue is created without a search in its team, a new ticket's status
is not exactly `Backlog`, a relation or parent names an unknown issue, a ticket's text breaks a
rule above, or a comment names a ticket id, a section, a file path or a secret. It also fails:

- a milestone update longer than three lines, with no link, or a second one on the same issue. An
  update is a comment marked `"kind": "update"`, or on an issue the plan blocks or moves to a
  status named like started, review, done or blocked. Moves to Backlog, Todo or Canceled are not
  milestones. Links are left out when looking for ticket ids, so a blocker's link is fine;
- a `needs-review` label added before the team's open ones were counted (`list-issues` with
  `"open": true`), or with no ask on that issue. An ask needs a sentence ending in `?` and the word
  "recommend"; one missing either fails as incomplete;
- a new ticket carrying `needs-review` whose title and first line never say decide, decision,
  approve, sign off, choose between, or "which ... should";
- two or more new tickets titled as steps ("Step 2", "Part 3", "(2/5)"), numbered 1, 2, 3 and
  otherwise the same, or each naming a file (Node.js and other libraries excepted).

It cannot judge whether a comment restates the description, whether the options are real, whether
`human` was used for a decision, whether the label is removed later, whether a team's own status
names mark a milestone, or whether tickets with different titles, versions or years are steps of
one outcome; read the plan for those.

Check a single ticket with `--ticket <ticket.md> --team <KEY>`. After sending, the read-back in step
9 is the check: any mismatch means fix it in Linear and read it again.
