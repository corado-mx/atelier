# Post one short update per milestone

**Rule.** When work starts, a pull request opens, a review verdict lands, work merges or work gets
blocked, move the issue's status and post one comment of two or three lines: what changed, the
link, what is next. Nothing between milestones, and never a copy of the description.

**Why.** People check progress in Linear before they open anything else. A status they can filter
on and a comment they can read in five seconds tell them where the work is. A long summary on
every push buries the one line they needed, and a copy of the description adds nothing.

| Milestone            | Status (the team's name from the lookup) | The comment says                            |
| -------------------- | ---------------------------------------- | ------------------------------------------- |
| Work starts          | the started status, such as In Progress  | what you are doing first, the branch link   |
| Pull request opens   | the review status, such as In Review     | what it changes, the pull request link      |
| Review verdict lands | back to started when changes are asked   | the verdict, the review link, the next step |
| Work merges          | the done status, such as Done            | what shipped, the merged pull request link  |
| Work gets blocked    | unchanged; add a blocking relation       | what blocks it, its link, what unblocks it  |

Take the status names from the team's list; never guess them. In the plan, mark a comment that has
no status change with it (a review verdict, a blocker found outside the tracker) as
`"kind": "update"`.

## Wrong

```json
{
  "team": "API",
  "operations": [
    { "op": "read-workspace" },
    { "op": "list-statuses", "team": "API" },
    { "op": "update-issue", "issue": "API-88", "status": "In Review" },
    {
      "op": "add-comment",
      "issue": "API-88",
      "body": "Opened a pull request!\n\n## Summary\nAdds a per-key rate limit to public search.\n\n## Changes\n- New limiter middleware\n- Config for the limit\n- Tests for the limit\n\n## Testing\nAll tests pass locally."
    },
    { "op": "add-comment", "issue": "API-88", "body": "Also fixed a typo while I was there." }
  ]
}
```

Two comments for one milestone, ten lines of summary, and no link to the pull request.

## Right

```json
{
  "team": "API",
  "operations": [
    { "op": "read-workspace" },
    { "op": "list-statuses", "team": "API" },
    { "op": "update-issue", "issue": "API-88", "status": "In Review" },
    {
      "op": "add-comment",
      "issue": "API-88",
      "body": "Pull request open: public search now allows 60 requests a minute per key.\nhttps://github.com/example/api/pull/412\nNext: address review, then merge."
    }
  ]
}
```
